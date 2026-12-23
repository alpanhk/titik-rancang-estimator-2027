// Validasi input kendali jadwal & biaya (A19, L3/L5).
// Murni, tanpa React: nilai tidak sah DITOLAK dengan pesan yang dapat dibaca
// pengguna, bukan dijepit diam-diam. Data lama tidak pernah diubah di sini.
import type { Dependency } from "@/domain/types";

export interface CheckResult {
  ok: boolean;
  message?: string;
}

const OK: CheckResult = { ok: true };
const bad = (message: string): CheckResult => ({ ok: false, message });
const finite = (x: number): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
export const fmtNum = (x: number) => new Intl.NumberFormat("id-ID", { maximumFractionDigits: 3 }).format(x);

/** Horizon minggu proyek: durasi proyek atau akhir aktivitas terjadwal, mana yang lebih jauh. */
export function horizonOf(durasi: number, activityEnds: readonly number[] = []): number {
  const ends = activityEnds.filter((x) => Number.isFinite(x));
  return Math.max(0, Math.ceil(Math.max(finite(durasi) ?? 0, 0, ...ends)));
}

export function checkProgressPct(x: number, label = "Progres"): CheckResult {
  if (finite(x) === null) return bad(`${label} harus angka yang valid.`);
  if (x < 0 || x > 100) return bad(`${label} ${fmtNum(x)}% di luar rentang 0–100%. Nilai tidak diubah.`);
  return OK;
}

export function checkWeek(week: number, horizon: number, label = "Minggu"): CheckResult {
  if (finite(week) === null) return bad(`${label} harus angka yang valid.`);
  const max = Math.max(0, finite(horizon) ?? 0);
  if (week < 0 || week > max) return bad(`${label} ${fmtNum(week)} di luar jadwal proyek (0–${fmtNum(max)} minggu). Nilai tidak diubah.`);
  return OK;
}

export function checkLag(lag: number, horizon: number): CheckResult {
  if (finite(lag) === null) return bad("Lag harus angka yang valid.");
  const max = Math.max(1, finite(horizon) ?? 0);
  if (Math.abs(lag) > max) return bad(`Lag ${fmtNum(lag)} minggu di luar batas jadwal (±${fmtNum(max)} minggu). Nilai tidak diubah.`);
  return OK;
}

export function checkCost(amount: number, label = "Biaya aktual"): CheckResult {
  if (finite(amount) === null) return bad(`${label} harus angka yang valid.`);
  if (amount < 0) return bad(`${label} tidak boleh negatif (${fmtNum(amount)}). Masukkan angka positif.`);
  if (amount === 0) return bad(`${label} harus lebih dari 0.`);
  return OK;
}

export function checkStartWeek(start: number): CheckResult {
  if (finite(start) === null) return bad("Mulai aktivitas harus angka yang valid.");
  if (start < 0) return bad(`Mulai aktivitas tidak boleh negatif (${fmtNum(start)} minggu). Nilai tidak diubah.`);
  return OK;
}

export function checkDuration(dur: number): CheckResult {
  if (finite(dur) === null) return bad("Durasi aktivitas harus angka yang valid.");
  if (dur <= 0) return bad(`Durasi aktivitas harus lebih dari 0 (${fmtNum(dur)} minggu). Nilai tidak diubah.`);
  return OK;
}

export function checkCrew(crew: number): CheckResult {
  if (finite(crew) === null) return bad("Regu harus angka yang valid.");
  if (crew < 1) return bad(`Regu minimal 1 orang (${fmtNum(crew)}). Nilai tidak diubah.`);
  return OK;
}

/**
 * Siklus tertutup bila dependensi `from → to` ditambahkan, atau null bila aman.
 * Hasil contoh: ["C", "A", "B", "C"] berarti C→A→B→C.
 */
export function dependencyCycle(deps: readonly Dependency[], from: string, to: string): string[] | null {
  if (from === to) return [from, from];
  const next = new Map<string, string[]>();
  for (const d of deps) {
    if (!d?.from || !d?.to) continue;
    next.set(d.from, [...(next.get(d.from) ?? []), d.to]);
  }
  // Cari jalur to → … → from; bila ada, from → to menutup siklus.
  const prev = new Map<string, string>();
  const queue = [to];
  const seen = new Set([to]);
  while (queue.length) {
    const cur = queue.shift()!;
    if (cur === from) {
      const path = [from];
      let at = from;
      while (at !== to) {
        at = prev.get(at)!;
        path.push(at);
      }
      // path = from → … → to; siklus penuh = from → to → … → from.
      return [from, ...path.slice().reverse()];
    }
    for (const n of next.get(cur) ?? [])
      if (!seen.has(n)) {
        seen.add(n);
        prev.set(n, cur);
        queue.push(n);
      }
  }
  return null;
}

/** ID dependensi yang berada pada siklus (termasuk dependensi diri) — untuk pembersihan eksplisit. */
export function cyclicDependencyIds(deps: readonly Dependency[]): string[] {
  const out: string[] = [];
  for (const d of deps) {
    if (!d?.id) continue;
    if (d.from === d.to || dependencyCycle(deps, d.from, d.to)) out.push(d.id);
  }
  return out;
}

/** Status warna indeks EVM (SPI/CPI): < 1 berarti di bawah rencana, selain itu baik. */
export function indexStatus(value: number): "good" | "bad" {
  return !Number.isFinite(value) || value < 1 ? "bad" : "good";
}
