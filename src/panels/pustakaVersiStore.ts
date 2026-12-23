// A22 · L5 penyimpanan riwayat versi katalog di localStorage.
//
// Privasi: yang disimpan hanya metadata paket (ID, versi, SHA-256, wilayah,
// periode, jumlah entri). Path berkas, nama berkas, atau rahasia TIDAK PERNAH
// ditulis. Semua akses penyimpanan disuntikkan agar dapat diuji tanpa DOM.
import {
  emptyCatalogHistory,
  parseCatalogHistory,
  serializeCatalogHistory,
  type CatalogHistory,
} from "@/domain/catalogVersion";

export const CATALOG_HISTORY_KEY = "tr.pustaka.katalog.riwayat.v1";

export interface HistoryStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

/** localStorage browser; null saat SSR, diblokir, atau tidak tersedia. */
export function browserHistoryStorage(): HistoryStorageLike | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadCatalogHistory(storage: HistoryStorageLike | null | undefined): { history: CatalogHistory; errors: string[] } {
  if (!storage) return { history: emptyCatalogHistory(), errors: ["Penyimpanan lokal tidak tersedia — riwayat versi tidak dibaca/ditulis."] };
  let raw: string | null;
  try {
    raw = storage.getItem(CATALOG_HISTORY_KEY);
  } catch {
    return { history: emptyCatalogHistory(), errors: ["Penyimpanan lokal tidak dapat dibaca."] };
  }
  if (raw === null) return { history: emptyCatalogHistory(), errors: [] };
  return parseCatalogHistory(raw);
}

/** Tulis lalu verifikasi baca-balik; ok hanya bila isi tersimpan identik. */
export function saveCatalogHistory(storage: HistoryStorageLike | null | undefined, history: CatalogHistory): { ok: boolean; message: string } {
  if (!storage) return { ok: false, message: "Penyimpanan lokal tidak tersedia — riwayat tidak ditulis." };
  const payload = serializeCatalogHistory(history);
  try {
    storage.setItem(CATALOG_HISTORY_KEY, payload);
    if (storage.getItem(CATALOG_HISTORY_KEY) !== payload) {
      return { ok: false, message: "Riwayat gagal terverifikasi: isi tersimpan tidak cocok." };
    }
    return { ok: true, message: "Riwayat versi tersimpan lokal." };
  } catch (e) {
    return { ok: false, message: `Riwayat tidak dapat disimpan: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export function clearCatalogHistory(storage: HistoryStorageLike | null | undefined): { ok: boolean; message: string } {
  if (!storage?.removeItem) return { ok: false, message: "Penyimpanan lokal tidak mendukung penghapusan riwayat." };
  try {
    storage.removeItem(CATALOG_HISTORY_KEY);
    return storage.getItem(CATALOG_HISTORY_KEY) === null
      ? { ok: true, message: "Riwayat versi lokal dikosongkan." }
      : { ok: false, message: "Riwayat belum kosong setelah dihapus." };
  } catch (e) {
    return { ok: false, message: `Riwayat tidak dapat dihapus: ${e instanceof Error ? e.message : String(e)}` };
  }
}

// ---------- jembatan React (useSyncExternalStore) ----------
// Riwayat adalah sistem eksternal (localStorage); komponen berlangganan
// snapshot-nya alih-alih menyalin ke state lewat efek.

const listeners = new Set<() => void>();

export function subscribeCatalogHistory(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function notifyCatalogHistory(): void {
  for (const listener of [...listeners]) listener();
}

/** Snapshot mentah stabil (string) untuk useSyncExternalStore di browser. */
export function catalogHistorySnapshot(): string {
  try {
    return browserHistoryStorage()?.getItem(CATALOG_HISTORY_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Snapshot SSR: kosong (localStorage tidak ada di server). */
export function catalogHistoryServerSnapshot(): string {
  return "";
}

/** Urai snapshot mentah; string kosong = riwayat kosong tanpa galat. */
export function parseHistorySnapshot(raw: string): { history: CatalogHistory; errors: string[] } {
  if (!raw) return { history: emptyCatalogHistory(), errors: [] };
  return parseCatalogHistory(raw);
}

/** Tulis riwayat ke localStorage browser dan beri tahu pelanggan bila berhasil. */
export function writeCatalogHistory(history: CatalogHistory): { ok: boolean; message: string } {
  const saved = saveCatalogHistory(browserHistoryStorage(), history);
  if (saved.ok) notifyCatalogHistory();
  return saved;
}

/** Kosongkan riwayat browser dan beri tahu pelanggan bila berhasil. */
export function clearBrowserCatalogHistory(): { ok: boolean; message: string } {
  const cleared = clearCatalogHistory(browserHistoryStorage());
  if (cleared.ok) notifyCatalogHistory();
  return cleared;
}
