// R2 · Mesin trial 14 hari berbasis jam dinding dengan penjaga jam mundur.
//
// Batas jaminan (jujur): secara offline tidak ada cara kriptografis untuk
// membuktikan waktu. Trial dihitung dari waktu pertama jalan dan "waktu
// tertinggi yang pernah terlihat" (high-water) yang disimpan lokal. Jam yang
// dimundurkan TIDAK memperpanjang trial; menghapus data aplikasi dapat memulai
// catatan baru dan hanya dapat dicegah sejauh data itu tidak dihapus. Karena
// itu keputusan lisensi tidak boleh mengorbankan data pengguna.
import { CLOCK_TOLERANCE_MS, DAY_MS, HOUR_MS, TRIAL_MS, TRIAL_RECORD_VERSION, type ClockAnomaly, type TrialInfo, type TrialRecord } from "./types";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** Validasi rekaman trial tersimpan; null bila rusak/tidak dikenal. */
export function parseTrialRecord(value: unknown): TrialRecord | null {
  if (!isRecord(value)) return null;
  if (value.v !== TRIAL_RECORD_VERSION) return null;
  if (typeof value.trialId !== "string" || !/^[a-z0-9-]{8,64}$/i.test(value.trialId)) return null;
  const firstRunAt = value.firstRunAt;
  const lastSeenAt = value.lastSeenAt;
  const launches = value.launches;
  if (!isTime(firstRunAt) || !isTime(lastSeenAt)) return null;
  if (lastSeenAt < firstRunAt) return null;
  if (typeof launches !== "number" || !Number.isInteger(launches) || launches < 1) return null;
  const anomaly = value.lastClockAnomaly;
  let lastClockAnomaly: ClockAnomaly | null = null;
  if (anomaly !== undefined && anomaly !== null) {
    if (!isRecord(anomaly)) return null;
    if (anomaly.kind !== "mundur") return null;
    const observedAt = anomaly.observedAt;
    const highWaterAt = anomaly.highWaterAt;
    const detectedAt = anomaly.detectedAt;
    if (!isTime(observedAt) || !isTime(highWaterAt) || !isTime(detectedAt)) return null;
    lastClockAnomaly = { kind: "mundur", observedAt, highWaterAt, detectedAt };
  }
  return {
    v: TRIAL_RECORD_VERSION,
    trialId: value.trialId,
    firstRunAt,
    lastSeenAt,
    launches,
    lastClockAnomaly,
  };
}

/** Rekaman trial baru saat aplikasi pertama kali dijalankan. */
export function newTrialRecord(now: number, trialId: string): TrialRecord {
  return { v: TRIAL_RECORD_VERSION, trialId, firstRunAt: now, lastSeenAt: now, launches: 1, lastClockAnomaly: null };
}

/**
 * Catat satu peluncuran/pemeriksaan.
 * - now > lastSeen  : waktu berjalan normal → naikkan high-water.
 * - now < lastSeen  : jam mundur → high-water DIPERTAHANKAN (tidak memperpanjang);
 *   selisih di luar toleransi dicatat sebagai anomali untuk ditampilkan.
 */
export function observeTrial(record: TrialRecord, now: number): TrialRecord {
  const rolledBack = now < record.lastSeenAt - CLOCK_TOLERANCE_MS;
  const anomaly: ClockAnomaly | null = rolledBack
    ? { kind: "mundur", observedAt: now, highWaterAt: record.lastSeenAt, detectedAt: now }
    : record.lastClockAnomaly ?? null;
  return { ...record, lastSeenAt: Math.max(record.lastSeenAt, now), lastClockAnomaly: anomaly };
}

/** Catat peluncuran aplikasi: observeTrial + jumlah peluncuran. */
export function advanceTrial(record: TrialRecord, now: number): TrialRecord {
  const observed = observeTrial(record, now);
  return { ...observed, launches: record.launches + 1 };
}

/**
 * Ringkas status trial. Referensi waktu = max(now, lastSeenAt) sehingga jam
 * mundur tidak pernah menambah sisa hari. Tepat pada 14 hari = kedaluwarsa.
 */
export function trialInfo(record: TrialRecord, now: number): TrialInfo {
  const reference = Math.max(now, record.lastSeenAt);
  const endsAt = record.firstRunAt + TRIAL_MS;
  const remainingMs = Math.max(0, endsAt - reference);
  return {
    trialId: record.trialId,
    firstRunAt: record.firstRunAt,
    lastSeenAt: record.lastSeenAt,
    endsAt,
    remainingMs,
    daysLeft: Math.floor(remainingMs / DAY_MS),
    hoursLeft: Math.floor((remainingMs % DAY_MS) / HOUR_MS),
    expired: remainingMs <= 0,
    launches: record.launches,
    clockAnomaly: record.lastClockAnomaly ?? null,
  };
}
