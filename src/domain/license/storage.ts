// R2 · Penyimpanan berlapis (utama + cadangan) dengan verifikasi baca-balik.
//
// Tujuan: lisensi/trial tidak hilang karena satu tulisan korup atau kuota penuh.
// Aturan:
// - Tulis = salin nilai utama lama ke cadangan, tulis utama, baca kembali, cocokkan.
// - Baca = utama; bila rusak, pulihkan dari cadangan dan laporkan (tidak diam-diam).
// - Tidak pernah menyentuh kunci lain (proyek pengguna tetap utuh apa pun hasilnya).
import type { LicenseStorage } from "./types";

export interface RedundantRead<T> {
  value: T | null;
  source: "none" | "primary" | "backup";
  /** Isi mentah dari sumber yang dipakai (untuk perbaikan utama dari cadangan). */
  raw: string | null;
  /** True bila ada isi utama tetapi tidak dapat diurai. */
  primaryCorrupt: boolean;
  /** True bila ada isi cadangan tetapi tidak dapat diurai. */
  backupCorrupt: boolean;
}

export interface RedundantWrite {
  ok: boolean;
  error?: string;
}

const backupKeyOf = (key: string) => `${key}.backup`;

function safeGet(storage: LicenseStorage, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

/** Baca nilai utama, lalu cadangan; parser menentukan validitas isi. */
export function readRedundant<T>(
  storage: LicenseStorage,
  key: string,
  parse: (raw: string) => T | null,
): RedundantRead<T> {
  const primaryRaw = safeGet(storage, key);
  if (primaryRaw !== null) {
    const parsed = parse(primaryRaw);
    if (parsed !== null) return { value: parsed, source: "primary", raw: primaryRaw, primaryCorrupt: false, backupCorrupt: false };
  }
  const backupRaw = safeGet(storage, backupKeyOf(key));
  if (backupRaw !== null) {
    const parsed = parse(backupRaw);
    if (parsed !== null) return { value: parsed, source: "backup", raw: backupRaw, primaryCorrupt: primaryRaw !== null, backupCorrupt: false };
    return { value: null, source: "none", raw: null, primaryCorrupt: primaryRaw !== null, backupCorrupt: true };
  }
  return { value: null, source: "none", raw: null, primaryCorrupt: primaryRaw !== null, backupCorrupt: false };
}

/**
 * Tulis berlapis dengan verifikasi baca-balik. Cadangan menyimpan nilai utama
 * SEBELUM ditimpa (hanya bila `isValid` menerimanya), sehingga isi utama yang
 * rusak tidak pernah menimpa cadangan yang masih baik.
 */
export function writeRedundant(
  storage: LicenseStorage,
  key: string,
  serialized: string,
  isValid?: (raw: string) => boolean,
): RedundantWrite {
  try {
    const previous = safeGet(storage, key);
    if (previous !== null && (!isValid || isValid(previous))) storage.setItem(backupKeyOf(key), previous);
    storage.setItem(key, serialized);
    if (safeGet(storage, key) !== serialized) {
      return { ok: false, error: "Tulisan tidak terverifikasi saat dibaca kembali." };
    }
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error && error.message ? error.message : String(error);
    return { ok: false, error: `Penyimpanan menolak tulisan: ${message}` };
  }
}

/** Hapus utama dan cadangan (hanya dipakai saat pengguna menghapus lisensi). */
export function removeRedundant(storage: LicenseStorage, key: string): void {
  try {
    storage.removeItem(key);
    storage.removeItem(backupKeyOf(key));
  } catch {
    /* penghapusan gagal tidak boleh menjatuhkan aplikasi */
  }
}

/** Kunci cadangan (untuk tes yang memeriksa pemulihan). */
export const backupKeyFor = backupKeyOf;
