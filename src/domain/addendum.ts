// Addendum / CCO / VO proyek (A18) — medan opsional `Project.addendum` lewat module augmentation.
// types.ts TIDAK disunting. Augmentasi hanya diketahui compiler bila berkas ini ikut dikompilasi;
// g5.ts (laporan 39/40) dan panel AdendumInputs sama-sama mengimpornya.
// Kontrak lengkap: S/A18/api.md. Aturan anti-hitung-ganda ada di auditAddendum().
import type { Project } from "./types";

export type AddendumKind = "addendum" | "cco" | "vo";
export const ADDENDUM_KINDS: readonly AddendumKind[] = ["addendum", "cco", "vo"];
export const ADDENDUM_KIND_LABEL: Record<AddendumKind, string> = {
  addendum: "Addendum",
  cco: "CCO",
  vo: "VO",
};

/** Satu dokumen perubahan kontrak. Semua nominal dalam Rp. */
export interface AddendumEntry {
  /** ID internal stabil (bukan nomor dokumen). */
  id: string;
  kind: AddendumKind;
  /** Nomor dokumen, mis. "ADD-01", "CCO-02", "VO-03". */
  nomor: string;
  /** Tanggal dokumen, ISO YYYY-MM-DD. */
  tanggal: string;
  /** Dasar dokumen (surat / berita acara / instruksi). */
  dasar: string;
  /** Nilai penambahan (Rp, ≥ 0). */
  penambahan: number;
  /** Nilai pengurangan (Rp, ≥ 0). */
  pengurangan: number;
  /** Saldo kontrak awal yang dinyatakan dokumen (opsional; diperiksa terhadap rantai). */
  saldoAwal?: number | null;
  /** Saldo kontrak akhir yang dinyatakan dokumen (opsional; harus = saldo awal + perubahan). */
  saldoAkhir?: number | null;
  /** Addendum induk untuk CCO/VO yang sudah tercakup (mencegah hitung ganda). */
  indukId?: string | null;
  /** Rujukan termin lama (ID TermEntry) sebagai acuan dokumen; bukan nilai tambah. */
  termRef?: string | null;
  note?: string;
}

export interface AddendumState {
  /** Dasar rantai saldo. Kosong = nilai RAB saat ini (sum.a) dipakai sebagai kontrak awal. */
  kontrakAwal?: number | null;
  entries?: AddendumEntry[];
}

declare module "./types" {
  interface Project {
    /** Data addendum/CCO/VO (opsional; proyek lama tidak punya medan ini). */
    addendum?: AddendumState;
  }
}

// ---------- Angka aman ----------
const amt = (v: unknown): number => (typeof v === "number" && isFinite(v) ? v : 0);
/** Uang sah: angka berhingga ≥ 0 (bukan NaN/Infinity/negatif). */
export const isMoney = (v: unknown): v is number => typeof v === "number" && isFinite(v) && v >= 0;
/** Toleransi setengah sen: nilai uang dianggap sama bila selisih ≤ 0,005 Rp. */
const moneyEq = (a: number, b: number): boolean => Math.abs(a - b) <= 0.005;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Tanggal ISO yang benar-benar ada (menolak 2026-02-31). */
export function isIsoDate(s: string): boolean {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export const addendumOf = (p: Project): AddendumState => p.addendum ?? {};
export const addendumEntriesOf = (p: Project): AddendumEntry[] => p.addendum?.entries ?? [];

/** Masalah identitas/nilai satu entri (tanpa melihat rantai). */
export function entryIssues(e: AddendumEntry): string[] {
  const out: string[] = [];
  if (!e.id || !e.id.trim()) out.push("ID entri kosong");
  if (!ADDENDUM_KINDS.includes(e.kind)) out.push(`jenis "${String(e.kind)}" tidak dikenal`);
  if (!e.nomor || !e.nomor.trim()) out.push("nomor belum diisi");
  if (!isIsoDate(e.tanggal)) out.push("tanggal belum diisi atau bukan YYYY-MM-DD yang sah");
  if (!e.dasar || !e.dasar.trim()) out.push("dasar belum diisi");
  if (!isMoney(e.penambahan)) out.push("penambahan bukan angka ≥ 0");
  if (!isMoney(e.pengurangan)) out.push("pengurangan bukan angka ≥ 0");
  if (isMoney(e.penambahan) && isMoney(e.pengurangan) && e.penambahan === 0 && e.pengurangan === 0)
    out.push("penambahan dan pengurangan keduanya nol — tidak ada perubahan");
  if (e.saldoAwal !== undefined && e.saldoAwal !== null && !isMoney(e.saldoAwal)) out.push("saldo awal bukan angka ≥ 0 / null");
  if (e.saldoAkhir !== undefined && e.saldoAkhir !== null && !isMoney(e.saldoAkhir)) out.push("saldo akhir bukan angka ≥ 0 / null");
  return out;
}

export type AddendumRowStatus = "aktif" | "tercakup" | "ganda";

export interface AddendumRow {
  /** Urutan tampil 1-based (urutan array = urutan dokumen/rantai). */
  index: number;
  entry: AddendumEntry;
  /** penambahan − pengurangan. */
  perubahan: number;
  /** Saldo awal hasil rantai (null bila baris tidak aktif). */
  saldoAwal: number | null;
  /** Saldo akhir hasil rantai (null bila baris tidak aktif). */
  saldoAkhir: number | null;
  status: AddendumRowStatus;
  issues: string[];
}

export interface AddendumAudit {
  kontrakAwal: number;
  kontrakAwalExplicit: boolean;
  nilaiRabSaatIni: number;
  rows: AddendumRow[];
  /** Baris yang ikut rantai dan total. */
  aktif: AddendumRow[];
  /** Σ penambahan baris aktif (bukan saldo). */
  totalPenambahan: number;
  /** Σ pengurangan baris aktif. */
  totalPengurangan: number;
  /** Σ (penambahan − pengurangan) baris aktif. */
  totalPerubahan: number;
  /** Saldo akhir tervalidasi (entri terakhir rantai) atau null bila rantai belum bersih. */
  saldoAkhir: number | null;
  /** Masalah global yang menahan final. */
  issues: string[];
  /** Catatan yang tidak menahan final. */
  warnings: string[];
  valid: boolean;
}

/**
 * Audit addendum/CCO/VO dari satu proyek.
 * - Rantai: saldo awal dokumen aktif pertama = kontrakAwal; berikutnya = saldo akhir sebelumnya.
 * - Saldo TIDAK dijumlahkan (kumulatif); total hanya memakai penambahan/pengurangan tiap dokumen.
 * - CCO/VO tercakup addendum induk (indukId) tidak masuk total.
 * - Nomor/ID ganda dikarantina: hanya kemunculan pertama dihitung.
 * - Termin lama tidak dibaca sama sekali di sini (bukan addendum).
 */
export function auditAddendum(p: Project, nilaiRab: number): AddendumAudit {
  const state = p.addendum ?? {};
  const entries = state.entries ?? [];
  const rab = isMoney(nilaiRab) ? nilaiRab : 0;
  const explicit = isMoney(state.kontrakAwal);
  const kontrakAwal = explicit ? (state.kontrakAwal as number) : rab;
  const issues: string[] = [];
  const warnings: string[] = [];
  if (explicit && !moneyEq(kontrakAwal, rab))
    warnings.push(
      `Kontrak awal addendum Rp${kontrakAwal} berbeda dari nilai RAB saat ini Rp${rab} — pastikan lingkup addendum belum ikut masuk RAB agar tidak dihitung dua kali.`,
    );

  const seenNomor = new Map<string, AddendumEntry>();
  const seenId = new Set<string>();
  const rows: AddendumRow[] = entries.map((entry, idx) => {
    const rowIssues = entryIssues(entry);
    let status: AddendumRowStatus = "aktif";
    const id = String(entry.id ?? "");
    if (!id || seenId.has(id)) {
      status = "ganda";
      rowIssues.push(`ID entri "${id || "(kosong)"}" ganda/kosong`);
    } else seenId.add(id);
    const nomorKey = String(entry.nomor ?? "").trim().toUpperCase();
    if (nomorKey) {
      const prev = seenNomor.get(nomorKey);
      if (prev) {
        status = "ganda";
        rowIssues.push(`nomor "${entry.nomor}" ganda dengan ${prev.id} — dikarantina agar tidak dihitung dua kali`);
      } else seenNomor.set(nomorKey, entry);
    }
    if (entry.indukId) {
      const induk = entries.find((x) => x.id === entry.indukId);
      if (!induk) rowIssues.push(`indukId "${entry.indukId}" tidak ditemukan`);
      else if (induk.id === entry.id) rowIssues.push("indukId menunjuk dirinya sendiri");
      else if (induk.kind !== "addendum") rowIssues.push(`indukId menunjuk ${induk.kind} "${induk.nomor}" — induk harus addendum`);
      else if (status !== "ganda") status = "tercakup";
    }
    return {
      index: idx + 1,
      entry,
      perubahan: amt(entry.penambahan) - amt(entry.pengurangan),
      saldoAwal: null,
      saldoAkhir: null,
      status,
      issues: rowIssues,
    };
  });

  let running = kontrakAwal;
  let prevTanggal = "";
  for (const r of rows) {
    if (r.status !== "aktif") continue;
    r.saldoAwal = running;
    r.saldoAkhir = running + r.perubahan;
    if (r.entry.saldoAwal !== undefined && r.entry.saldoAwal !== null && !moneyEq(r.entry.saldoAwal, running))
      r.issues.push(`saldo awal tersimpan Rp${r.entry.saldoAwal} ≠ saldo rantai Rp${running}`);
    if (r.entry.saldoAkhir !== undefined && r.entry.saldoAkhir !== null && !moneyEq(r.entry.saldoAkhir, r.saldoAkhir))
      r.issues.push(`saldo akhir tersimpan Rp${r.entry.saldoAkhir} ≠ Rp${r.saldoAkhir} (saldo awal + perubahan)`);
    if (prevTanggal && r.entry.tanggal && r.entry.tanggal < prevTanggal)
      r.issues.push(`tanggal ${r.entry.tanggal} lebih awal dari dokumen sebelumnya (${prevTanggal})`);
    if (r.entry.tanggal) prevTanggal = r.entry.tanggal;
    running = r.saldoAkhir;
  }

  const aktif = rows.filter((r) => r.status === "aktif");
  if (rows.length && !aktif.length) issues.push("Semua dokumen tercakup/dikarantina — tidak ada perubahan aktif pada rantai saldo.");
  const rantaiBersih = aktif.every((r) => r.issues.length === 0);
  const totalPenambahan = aktif.reduce((s, r) => s + amt(r.entry.penambahan), 0);
  const totalPengurangan = aktif.reduce((s, r) => s + amt(r.entry.pengurangan), 0);
  const totalPerubahan = aktif.reduce((s, r) => s + r.perubahan, 0);
  const saldoAkhir = aktif.length && rantaiBersih ? running : null;
  return {
    kontrakAwal,
    kontrakAwalExplicit: explicit,
    nilaiRabSaatIni: rab,
    rows,
    aktif,
    totalPenambahan,
    totalPengurangan,
    totalPerubahan,
    saldoAkhir,
    issues,
    warnings,
    valid: issues.length === 0 && rows.every((r) => r.issues.length === 0),
  };
}

// ---------- Pengubah proyek murni (dipakai panel lewat mutate) ----------
const sameEntry = (a: AddendumEntry, b: AddendumEntry): boolean =>
  a.id === b.id && a.kind === b.kind && a.nomor === b.nomor && a.tanggal === b.tanggal && a.dasar === b.dasar &&
  a.penambahan === b.penambahan && a.pengurangan === b.pengurangan &&
  (a.saldoAwal ?? null) === (b.saldoAwal ?? null) && (a.saldoAkhir ?? null) === (b.saldoAkhir ?? null) &&
  (a.indukId ?? null) === (b.indukId ?? null) && (a.termRef ?? null) === (b.termRef ?? null) &&
  (a.note ?? "") === (b.note ?? "");

export function addAddendumEntry(p: Project, entry: AddendumEntry): Project {
  return { ...p, addendum: { ...(p.addendum ?? {}), entries: [...(p.addendum?.entries ?? []), entry] } };
}

export function updateAddendumEntry(p: Project, id: string, patch: Partial<AddendumEntry>): Project {
  const entries = p.addendum?.entries ?? [];
  let changed = false;
  const next = entries.map((e) => {
    if (e.id !== id) return e;
    const merged: AddendumEntry = { ...e, ...patch, id: e.id };
    if (sameEntry(merged, e)) return e;
    changed = true;
    return merged;
  });
  return changed ? { ...p, addendum: { ...(p.addendum ?? {}), entries: next } } : p;
}

export function removeAddendumEntry(p: Project, id: string): Project {
  const entries = p.addendum?.entries ?? [];
  if (!entries.some((e) => e.id === id)) return p;
  const next = entries.filter((e) => e.id !== id).map((e) => (e.indukId === id ? { ...e, indukId: null } : e));
  return { ...p, addendum: { ...(p.addendum ?? {}), entries: next } };
}

export function setAddendumKontrakAwal(p: Project, value: number | null): Project {
  const cur = p.addendum?.kontrakAwal ?? null;
  const next = value === null ? null : isMoney(value) ? value : cur;
  if ((cur ?? null) === (next ?? null)) return p;
  return { ...p, addendum: { ...(p.addendum ?? {}), kontrakAwal: next } };
}

export function emptyAddendumEntry(kind: AddendumKind, id: string, nomor: string): AddendumEntry {
  return { id, kind, nomor, tanggal: "", dasar: "", penambahan: 0, pengurangan: 0 };
}

/** Nomor berikutnya per jenis (ADD-01, CCO-01, VO-01, ...) tanpa menimpa nomor yang sudah dipakai. */
export function nextAddendumNumber(kind: AddendumKind, entries: readonly AddendumEntry[]): string {
  const prefix = kind === "addendum" ? "ADD" : kind === "cco" ? "CCO" : "VO";
  const used = new Set(entries.filter((e) => e.kind === kind).map((e) => String(e.nomor ?? "").trim().toUpperCase()));
  let n = 1;
  while (used.has(`${prefix}-${String(n).padStart(2, "0")}`)) n++;
  return `${prefix}-${String(n).padStart(2, "0")}`;
}

// ---------- Impor berkas ----------
/**
 * Validasi ketat `Project.addendum` saat impor. `undefined` = medan tidak ada;
 * string = alasan penolakan (impor harus dibatalkan utuh, bukan dibuang diam-diam).
 * A23 memanggil ini dari validateImported() di state/project.ts.
 */
export function parseAddendumImport(raw: unknown): AddendumState | string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const bad = (why: string) => `addendum rusak: ${why} — impor ditolak`;
  if (!isObj(raw)) return bad("bukan objek");
  let kontrakAwal: number | null | undefined;
  if (raw.kontrakAwal !== undefined && raw.kontrakAwal !== null) {
    if (!isMoney(raw.kontrakAwal)) return bad("kontrakAwal tidak sah");
    kontrakAwal = raw.kontrakAwal;
  }
  let entries: AddendumEntry[] | undefined;
  if (raw.entries !== undefined && raw.entries !== null) {
    if (!Array.isArray(raw.entries)) return bad("entries bukan daftar");
    entries = [];
    const ids = new Set<string>();
    for (let i = 0; i < raw.entries.length; i++) {
      const e = raw.entries[i] as unknown;
      if (!isObj(e)) return bad(`entri ke-${i + 1} bukan objek`);
      const id = typeof e.id === "string" ? e.id.trim() : "";
      if (!id) return bad(`entri ke-${i + 1} tanpa id`);
      if (ids.has(id)) return bad(`id entri ganda "${id}"`);
      ids.add(id);
      if (e.kind !== "addendum" && e.kind !== "cco" && e.kind !== "vo") return bad(`entri ${id}: jenis tidak dikenal`);
      if (typeof e.nomor !== "string" || typeof e.tanggal !== "string" || typeof e.dasar !== "string")
        return bad(`entri ${id}: nomor/tanggal/dasar harus teks`);
      if (!isMoney(e.penambahan) || !isMoney(e.pengurangan)) return bad(`entri ${id}: penambahan/pengurangan tidak sah`);
      const optMoney = (k: "saldoAwal" | "saldoAkhir"): number | undefined | string => {
        const v = e[k];
        if (v === undefined || v === null) return undefined;
        return isMoney(v) ? v : `${k} tidak sah`;
      };
      const saldoAwal = optMoney("saldoAwal");
      if (typeof saldoAwal === "string") return bad(`entri ${id}: ${saldoAwal}`);
      const saldoAkhir = optMoney("saldoAkhir");
      if (typeof saldoAkhir === "string") return bad(`entri ${id}: ${saldoAkhir}`);
      // Galat dibedakan lewat daftar terpisah: teks yang sah tidak boleh terbaca sebagai pesan galat.
      const bukanTeks: string[] = [];
      const optText = (k: "indukId" | "termRef" | "note"): string | undefined => {
        const v = e[k];
        if (v === undefined || v === null) return undefined;
        if (typeof v === "string") return v;
        bukanTeks.push(`${k} bukan teks`);
        return undefined;
      };
      const indukId = optText("indukId"), termRef = optText("termRef"), note = optText("note");
      if (bukanTeks.length) return bad(`entri ${id}: ${bukanTeks[0]}`);
      entries.push({
        id,
        kind: e.kind,
        nomor: e.nomor,
        tanggal: e.tanggal,
        dasar: e.dasar,
        penambahan: e.penambahan,
        pengurangan: e.pengurangan,
        ...(saldoAwal !== undefined ? { saldoAwal } : {}),
        ...(saldoAkhir !== undefined ? { saldoAkhir } : {}),
        ...(indukId !== undefined ? { indukId } : {}),
        ...(termRef !== undefined ? { termRef } : {}),
        ...(note !== undefined ? { note } : {}),
      });
    }
  }
  return {
    ...(kontrakAwal !== undefined ? { kontrakAwal } : {}),
    ...(entries !== undefined ? { entries } : {}),
  };
}
