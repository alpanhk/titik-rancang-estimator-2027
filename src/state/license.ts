"use client";
// R2 · Penghubung React untuk layanan lisensi.
// Layanan memakai localStorage aplikasi (kunci sendiri), jam sistem, dan registry
// kunci publik. Tidak ada rahasia di sisi klien; kunci privat hanya di penerbit.
import { useEffect, useSyncExternalStore } from "react";
import { LICENSE_PUBLIC_KEYS } from "@/domain/license/keys";
import { LicenseService } from "@/domain/license/service";
import type { ImportOutcome, LicenseSnapshot } from "@/domain/license/types";
import { webCryptoVerifier } from "@/domain/license/verify";

const INITIAL: LicenseSnapshot = { state: "trial-unknown", license: null, trial: null, problems: [], checkedAt: 0 };

let service: LicenseService | null | undefined;
let pending: Promise<void> | null = null;
let snapshot: LicenseSnapshot = INITIAL;
const listeners = new Set<() => void>();

function publish(next: LicenseSnapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

function getService(): LicenseService | null {
  if (service !== undefined) return service;
  if (typeof window === "undefined") return null;
  const subtle = globalThis.crypto?.subtle;
  service = new LicenseService({
    storage: window.localStorage,
    now: () => Date.now(),
    keys: LICENSE_PUBLIC_KEYS,
    verifier: subtle ? webCryptoVerifier(subtle) : null,
  });
  return service;
}

/** Muat sekali (idempoten); aman dipanggil banyak komponen. */
export function initLicense(): Promise<void> {
  if (pending) return pending;
  const svc = getService();
  if (!svc || svc.isReady()) return Promise.resolve();
  pending = svc
    .init()
    .then((snap) => publish(snap))
    .catch(() => {
      // init() dirancang tidak melempar; jaring pengaman agar UI tetap hidup.
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** Periksa ulang waktu (mis. panel dibuka lama). */
export function refreshLicense(): LicenseSnapshot | null {
  const svc = getService();
  if (!svc || !svc.isReady()) return null;
  const snap = svc.refresh();
  publish(snap);
  return snap;
}

/** Impor teks berkas lisensi; status lama dipertahankan bila gagal. */
export async function importLicenseText(text: string, sourceName?: string): Promise<ImportOutcome | null> {
  const svc = getService();
  if (!svc) return null;
  if (!svc.isReady()) await initLicense();
  const out = await svc.importText(text, sourceName);
  publish(out.snapshot);
  return out;
}

/** Hapus lisensi (trial tidak dihapus; data proyek tidak disentuh). */
export function removeLicense(): LicenseSnapshot | null {
  const svc = getService();
  if (!svc) return null;
  const snap = svc.removeLicense();
  publish(snap);
  return snap;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getLicenseSnapshot(): LicenseSnapshot {
  return snapshot;
}

/** Hook status lisensi; memuat status saat pertama dipakai. */
export function useLicense(): LicenseSnapshot {
  const snap = useSyncExternalStore(subscribe, getLicenseSnapshot, () => INITIAL);
  useEffect(() => {
    void initLicense();
  }, []);
  return snap;
}
