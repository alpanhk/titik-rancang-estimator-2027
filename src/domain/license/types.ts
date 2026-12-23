// R2 · Lisensi lifetime + trial 14 hari dengan aktivasi penuh offline.
//
// Modul domain murni: tanpa React, DOM, IPC atau jaringan. Semua waktu, penyimpanan
// dan verifikasi tanda tangan diberikan lewat dependensi agar dapat diuji dengan
// jam terkontrol, penyimpanan tiruan dan kredensial uji terisolasi.
//
// Berkas lisensi = amplop JSON bertanda tangan Ed25519:
//   { "format": "tr-license/1", "keyId": "...",
//     "payload": "<base64url JSON kanonik>", "signature": "<base64url 64 byte>" }
// Hanya MATERIAL VERIFIKASI PUBLIK (public key) yang boleh dibundel aplikasi.
// Kunci privat dan alat penerbit berada di luar repositori distribusi.

/** Identitas produk yang tertanam di dalam payload lisensi. */
export const LICENSE_PRODUCT_ID = "titik-rancang-estimator";
export const LICENSE_PRODUCT_NAME = "Titik Rancang Estimator";

/** Format amplop yang dikenal versi aplikasi ini. */
export const LICENSE_FORMAT = "tr-license/1";
export const LICENSE_PAYLOAD_VERSION = 1;

/** Panjang trial resmi: 14 hari penuh (bukan 14 hari kalender lokal). */
export const TRIAL_DAYS = 14;
export const TRIAL_MS = TRIAL_DAYS * 24 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;

/**
 * Toleransi jam untuk PELAPORAN anomali saja. Kedaluwarsa selalu dihitung dari
 * waktu tertinggi yang pernah terlihat (high-water), jadi jam yang dimundurkan
 * tidak pernah memperpanjang trial, sekalipun selisihnya di bawah toleransi.
 */
export const CLOCK_TOLERANCE_MS = 60 * 60 * 1000;

/** Versi rekaman penyimpanan lokal. Naikkan bila bentuk berubah. */
export const LICENSE_RECORD_VERSION = 1;
export const TRIAL_RECORD_VERSION = 1;

/** Jenis lisensi yang didukung aplikasi ini. */
export type LicenseKind = "lifetime";

export interface LicenseCustomer {
  name?: string;
  organization?: string;
}

/** Isi lisensi yang ditandatangani penerbit. */
export interface LicensePayload {
  /** Versi skema payload. */
  v: number;
  /** ID produk; harus sama dengan LICENSE_PRODUCT_ID. */
  product: string;
  /** Jenis lisensi (saat ini hanya lifetime). */
  kind: LicenseKind | string;
  /** ID lisensi unik dari penerbit (bila ada, untuk dukungan & pelacakan). */
  licenseId: string;
  /** Waktu terbit ISO-8601. */
  issuedAt: string;
  customer?: LicenseCustomer;
  /** Jumlah perangkat/seat bila penerbit menetapkannya. */
  seats?: number;
  /** Fitur yang dibuka; kosong/absen = fitur standar. */
  features?: string[];
  note?: string;
}

/** Amplop berkas lisensi apa adanya dari disk. */
export interface LicenseEnvelope {
  format: string;
  keyId: string;
  payload: string;
  signature: string;
}

/** Public key yang boleh dibundel (material verifikasi publik saja). */
export interface LicensePublicKey {
  id: string;
  /** Kunci publik Ed25519 32 byte dalam hex. */
  publicKeyHex: string;
  label: string;
  /**
   * production = sah untuk distribusi; demo/test = hanya untuk pengembangan.
   * Aplikasi distribusi wajib hanya memuat production.
   */
  purpose: "production" | "demo" | "test";
}

export type LicenseKeyRegistry = Record<string, LicensePublicKey>;

/** Verifikasi tanda tangan (dapat diimplementasikan WebCrypto/native/pustaka uji). */
export type LicenseVerifier = (
  message: Uint8Array,
  signature: Uint8Array,
  publicKey: Uint8Array,
) => Promise<boolean>;

/** Penyimpanan kunci-nilai minimal (localStorage pada aplikasi, Map pada tes). */
export interface LicenseStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Kode masalah lisensi yang stabil untuk UI, log dan tes. */
export type LicenseProblemCode =
  | "ENVELOPE_JSON"
  | "ENVELOPE_FORMAT"
  | "ENVELOPE_FIELD"
  | "PAYLOAD_ENCODING"
  | "PAYLOAD_JSON"
  | "PAYLOAD_SCHEMA"
  | "UNKNOWN_KEY"
  | "BAD_SIGNATURE"
  | "WRONG_PRODUCT"
  | "UNSUPPORTED_KIND"
  | "UNSUPPORTED_VERSION"
  | "VERIFIER_UNAVAILABLE"
  | "VERIFIER_ERROR"
  | "STORAGE_READ"
  | "STORAGE_WRITE"
  | "STORAGE_READBACK"
  | "TRIAL_CORRUPT"
  | "TRIAL_UNREADABLE"
  | "CLOCK_ROLLBACK"
  | "LICENSE_STORED_INVALID";

export interface LicenseProblem {
  code: LicenseProblemCode;
  /** Pesan siap tampil dalam bahasa Indonesia. */
  message: string;
  severity: "info" | "warning" | "error";
}

/** Rekaman trial yang disimpan lokal. */
export interface TrialRecord {
  v: number;
  /** Identitas trial acak; membantu dukungan tanpa mengidentifikasi perangkat. */
  trialId: string;
  /** Waktu pertama aplikasi dijalankan (epoch ms). */
  firstRunAt: number;
  /** Waktu tertinggi yang pernah terlihat (epoch ms) - penjaga jam mundur. */
  lastSeenAt: number;
  /** Jumlah peluncuran yang tercatat. */
  launches: number;
  /** Anomali jam terakhir, bila ada. */
  lastClockAnomaly?: ClockAnomaly | null;
}

export interface ClockAnomaly {
  kind: "mundur";
  /** Waktu jam sistem saat anomali terdeteksi. */
  observedAt: number;
  /** Waktu tertinggi yang sudah tercatat sebelumnya. */
  highWaterAt: number;
  detectedAt: number;
}

/** Rekaman lisensi tersimpan (amplop + metadata impor, bukan rahasia). */
export interface StoredLicenseRecord {
  v: number;
  envelope: LicenseEnvelope;
  importedAt: number;
  sourceName?: string;
}

/** Lisensi yang sudah terverifikasi. */
export interface VerifiedLicense {
  licenseId: string;
  kind: LicenseKind;
  customer: LicenseCustomer | null;
  seats: number | null;
  features: string[];
  issuedAt: string;
  keyId: string;
  importedAt: number;
  sourceName: string | null;
}

export interface TrialInfo {
  trialId: string;
  firstRunAt: number;
  lastSeenAt: number;
  endsAt: number;
  /** Sisa waktu pada waktu pemeriksaan (0 bila habis). */
  remainingMs: number;
  daysLeft: number;
  hoursLeft: number;
  expired: boolean;
  launches: number;
  clockAnomaly: ClockAnomaly | null;
}

/**
 * Status lisensi aplikasi:
 * - licensed      : lisensi lifetime sah (tidak terpengaruh waktu).
 * - trial         : masa uji 14 hari masih berjalan.
 * - trial-expired : masa uji habis; perilaku pembatasan ditentukan kebijakan.
 * - trial-unknown : rekaman trial rusak/tidak terbaca; tidak memulai trial baru diam-diam.
 */
export type LicenseStateKind = "licensed" | "trial" | "trial-expired" | "trial-unknown";

export interface LicenseSnapshot {
  state: LicenseStateKind;
  license: VerifiedLicense | null;
  trial: TrialInfo | null;
  problems: LicenseProblem[];
  /** Waktu pemeriksaan (epoch ms). */
  checkedAt: number;
}

export type ImportOutcome =
  | { ok: true; snapshot: LicenseSnapshot; license: VerifiedLicense }
  | { ok: false; code: LicenseProblemCode; message: string; snapshot: LicenseSnapshot };
