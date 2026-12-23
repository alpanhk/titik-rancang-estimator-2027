// A17 L6 — catatan harian bertanggal milik proyek (laporan 34 harian/mingguan/bulanan).
// Modul murni tanpa React/store: model data, validasi jujur, rekap minggu/bulan, dan penghalang final.
// Medan disimpan pada Project lewat module augmentation (types.ts tidak disunting).
import type { Project } from "./types";

/** Satu catatan harian bertanggal. Semua medan selain id/tanggal/catatan opsional dan tidak dikarang. */
export interface HarianNote {
  /** ID internal stabil (HD-...). */
  id: string;
  /** Tanggal ISO lokal YYYY-MM-DD yang nyata (bukan sekadar berpola). */
  tanggal: string;
  /** Uraian kegiatan/pekerjaan hari itu. */
  catatan: string;
  cuaca?: string;
  /** Jumlah tenaga hadir dalam orang; kosong = tidak dicatat (bukan 0). */
  tenaga?: number;
  kendala?: string;
  /** Waktu simpan terakhir (epoch ms) untuk jejak perubahan; tidak wajib. */
  updatedAt?: number;
}

declare module "./types" {
  interface Project {
    /** Catatan harian bertanggal (L6). Opsional agar proyek lama tetap sah tanpa medan ini. */
    harian?: HarianNote[];
  }
}

const DAY_MS = 86400000;
const HARIAN_TANGGAL_RE = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n: number): string => String(n).padStart(2, "0");
const isoOf = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Tanggal ISO nyata: berpola YYYY-MM-DD dan ada di kalender (2026-02-31 ditolak, 2024-02-29 diterima). */
export function isIsoDate(s: unknown): s is string {
  if (typeof s !== "string" || !HARIAN_TANGGAL_RE.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/** Epoch ms tengah malam lokal, atau null bila tanggal tidak nyata. */
export function dateMs(s: string): number | null {
  if (!isIsoDate(s)) return null;
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
}

/** Tambah hari pada tanggal ISO nyata; "" bila tanggal dasar tidak sah. */
export function addDays(s: string, n: number): string {
  const ms = dateMs(s);
  if (ms === null) return "";
  const d = new Date(ms);
  d.setDate(d.getDate() + n);
  return isoOf(d);
}

/**
 * Minggu proyek dari tanggal kalender: 7 hari per minggu dihitung dari tanggal mulai.
 * null bila tanggal tidak sah atau sebelum mulai (tidak dipaksa menjadi minggu 0).
 */
export function weekOfDate(startDate: string, tanggal: string): number | null {
  const a = dateMs(startDate);
  const b = dateMs(tanggal);
  if (a === null || b === null) return null;
  const days = Math.round((b - a) / DAY_MS);
  if (days < 0) return null;
  return Math.floor(days / 7);
}

/** Daftar catatan harian proyek (aman untuk data lama/rusak: bukan array = kosong). */
export function harianNotesOf(p: Project | null | undefined): HarianNote[] {
  const raw = p?.harian;
  return Array.isArray(raw) ? raw.filter((n): n is HarianNote => !!n && typeof n === "object") : [];
}

/** Urut kronologis (tanggal lalu ID); newestFirst untuk tampilan input. */
export function sortHarian(notes: readonly HarianNote[], newestFirst = false): HarianNote[] {
  const out = [...notes].sort((a, b) => {
    const da = isIsoDate(a.tanggal) ? a.tanggal : "";
    const db = isIsoDate(b.tanggal) ? b.tanggal : "";
    return da.localeCompare(db) || String(a.id ?? "").localeCompare(String(b.id ?? ""));
  });
  return newestFirst ? out.reverse() : out;
}

export interface HarianDraft {
  tanggal: string;
  catatan: string;
  tenaga?: number | null;
}

/** Validasi isian yang sedang diketik (pesan untuk pengguna; kosong = boleh disimpan). */
export function validateHarianDraft(d: HarianDraft): string[] {
  const out: string[] = [];
  if (!isIsoDate(d.tanggal)) out.push(`Tanggal harian "${d.tanggal || "(kosong)"}" tidak sah — gunakan tanggal YYYY-MM-DD yang nyata.`);
  if (!d.catatan || !d.catatan.trim()) out.push("Uraian catatan harian masih kosong.");
  if (d.tenaga !== undefined && d.tenaga !== null && (typeof d.tenaga !== "number" || !isFinite(d.tenaga) || d.tenaga < 0))
    out.push(`Jumlah tenaga ${String(d.tenaga)} tidak sah — isi angka ≥ 0 atau kosongkan.`);
  return out;
}

export interface HarianValidationOptions {
  /** Tanggal mulai proyek dari kalender jadwal (bawaan integration.calendarOf). */
  startDate: string;
  /** Minggu laporan efektif (reportWeekOf). */
  reportWeek: number;
}

export interface HarianIssue {
  level: "error" | "warning";
  id?: string;
  tanggal?: string;
  message: string;
}

/**
 * Validasi entri tersimpan. Galat = final laporan 34 ditahan; peringatan = entri tetap sah
 * tetapi tidak masuk rekap atau berpotensi salah sasaran saat diedit.
 */
export function validateHarianNotes(notes: readonly HarianNote[], opts: HarianValidationOptions): HarianIssue[] {
  const out: HarianIssue[] = [];
  const ids = new Map<string, number>();
  const dates = new Map<string, number>();
  notes.forEach((n, i) => {
    const label = `#${i + 1}${n.id ? ` (${n.id})` : ""}`;
    const issue = (level: HarianIssue["level"], message: string) => out.push({ level, id: n.id, tanggal: n.tanggal, message });
    if (!n.id || typeof n.id !== "string") issue("error", `Catatan harian ${label} tanpa ID internal.`);
    else ids.set(n.id, (ids.get(n.id) ?? 0) + 1);
    if (!isIsoDate(n.tanggal)) {
      issue("error", `Catatan harian ${label} bertanggal "${n.tanggal ?? "(kosong)"}" tidak sah (format YYYY-MM-DD yang nyata).`);
    } else {
      dates.set(n.tanggal, (dates.get(n.tanggal) ?? 0) + 1);
      const w = weekOfDate(opts.startDate, n.tanggal);
      if (w === null)
        issue("error", `Catatan harian ${label} (${n.tanggal}) berada sebelum tanggal mulai proyek ${opts.startDate} sehingga tidak dapat dipetakan ke minggu.`);
      else if (w > opts.reportWeek)
        issue("warning", `Catatan harian ${label} (${n.tanggal}, minggu ${w}) setelah minggu laporan ${opts.reportWeek}; tetap tersimpan tetapi tidak masuk rekap mingguan/bulanan laporan.`);
    }
    if (!n.catatan || !n.catatan.trim()) issue("error", `Catatan harian ${label} belum berisi uraian.`);
    if (n.tenaga !== undefined && n.tenaga !== null && (typeof n.tenaga !== "number" || !isFinite(n.tenaga) || n.tenaga < 0))
      issue("error", `Catatan harian ${label}: jumlah tenaga ${String(n.tenaga)} tidak sah (harus angka ≥ 0 atau dikosongkan).`);
  });
  for (const [id, count] of ids)
    if (count > 1) out.push({ level: "error", id, message: `ID ganda catatan harian "${id}" (${count} entri) — ID harus unik agar edit/hapus tidak salah sasaran.` });
  for (const [tanggal, count] of dates)
    if (count > 1) out.push({ level: "warning", tanggal, message: `Tanggal ${tanggal} memiliki lebih dari satu catatan (${count}); rekap menjumlahkan tenaga semua entri dan uraian tetap terpisah.` });
  return out;
}

export interface HarianWeekRecap {
  week: number;
  start: string;
  end: string;
  entries: HarianNote[];
  /** Jumlah tenaga tercatat (orang) pada minggu ini; entri tanpa tenaga tidak dihitung 0. */
  tenaga: number;
  tenagaMissing: number;
  /** Tanggal unik terurut. */
  dates: string[];
}

export interface HarianMonthRecap {
  month: number;
  firstWeek: number;
  lastWeek: number;
  entries: HarianNote[];
  tenaga: number;
  tenagaMissing: number;
}

export interface HarianRecap {
  /** Minggu 0..reportWeek, selalu lengkap termasuk minggu tanpa catatan. */
  weeks: HarianWeekRecap[];
  /** Bulan 1..ceil((reportWeek+1)/4) dengan pola minggu 0–3 = Bulan 1. */
  months: HarianMonthRecap[];
  /** Catatan setelah minggu laporan (tetap tersimpan, tidak masuk rekap). */
  outside: HarianNote[];
  /** Catatan dengan tanggal tidak sah/sebelum mulai. */
  invalid: HarianNote[];
  totalTenaga: number;
  tenagaMissing: number;
}

/** Rekap minggu dan bulan dari catatan harian; tidak mengarang nilai untuk tenaga yang kosong. */
export function recapHarian(notes: readonly HarianNote[], opts: HarianValidationOptions): HarianRecap {
  const last = Number.isFinite(opts.reportWeek) ? Math.max(0, Math.floor(opts.reportWeek)) : 0;
  const weeks: HarianWeekRecap[] = Array.from({ length: last + 1 }, (_, week) => ({
    week,
    start: addDays(opts.startDate, week * 7),
    end: addDays(opts.startDate, week * 7 + 6),
    entries: [],
    tenaga: 0,
    tenagaMissing: 0,
    dates: [],
  }));
  const monthOf = (week: number): number => Math.floor(week / 4) + 1;
  const months: HarianMonthRecap[] = Array.from({ length: monthOf(last) }, (_, i) => ({
    month: i + 1,
    firstWeek: i * 4,
    lastWeek: Math.min(i * 4 + 3, last),
    entries: [],
    tenaga: 0,
    tenagaMissing: 0,
  }));
  const outside: HarianNote[] = [];
  const invalid: HarianNote[] = [];
  let totalTenaga = 0;
  let tenagaMissing = 0;
  for (const n of notes) {
    const w = weekOfDate(opts.startDate, n.tanggal);
    if (w === null) invalid.push(n);
    else if (w > last) outside.push(n);
    else {
      const validTenaga = typeof n.tenaga === "number" && isFinite(n.tenaga) && n.tenaga >= 0;
      const wk = weeks[w];
      if (wk) {
        wk.entries.push(n);
        if (validTenaga) wk.tenaga += n.tenaga as number;
        else wk.tenagaMissing += 1;
        if (!wk.dates.includes(n.tanggal)) wk.dates.push(n.tanggal);
      }
      const mo = months[monthOf(w) - 1];
      if (mo) {
        mo.entries.push(n);
        if (validTenaga) mo.tenaga += n.tenaga as number;
        else mo.tenagaMissing += 1;
      }
      if (validTenaga) totalTenaga += n.tenaga as number;
      else tenagaMissing += 1;
    }
  }
  for (const w of weeks) w.dates.sort();
  return { weeks, months, outside: sortHarian(outside), invalid: sortHarian(invalid), totalTenaga, tenagaMissing };
}

/** Pesan penahan lama dipertahankan persis (kontrak tampilan laporan 34) saat belum ada catatan harian. */
export const HARIAN_EMPTY_MSG =
  "Belum ada catatan harian di model (data tersimpan mingguan) — isi opname mingguan di Pengendalian Biaya; laporan harian ditahan.";

/**
 * Penghalang final dari catatan harian saja (satu sumber untuk laporan 34 dan panel input).
 * Kosong = tidak ada penghalang dari catatan harian; penghalang laporan lain tetap berlaku.
 */
export function harianFinalBlockers(notes: readonly HarianNote[], opts: HarianValidationOptions): string[] {
  if (!notes.length) return [HARIAN_EMPTY_MSG];
  return validateHarianNotes(notes, opts)
    .filter((i) => i.level === "error")
    .map((i) => `Catatan harian ditahan: ${i.message}`);
}
