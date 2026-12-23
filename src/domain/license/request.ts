// R2 · Permintaan aktivasi lokal: artefak teks yang dapat dikirim pengguna ke
// penerbit untuk meminta berkas lisensi. TIDAK memuat data proyek, nama
// pengguna, atau sidik jari perangkat (keputusan K10 masih milik pemilik).
import { canonicalJson } from "./envelope";
import { LICENSE_PRODUCT_ID, type LicenseSnapshot } from "./types";

export const ACTIVATION_REQUEST_FORMAT = "tr-activation-request/1";

export interface ActivationRequest {
  format: string;
  product: string;
  generatedAt: string;
  trialId: string | null;
  licenseId: string | null;
  note: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Bangun teks permintaan (JSON rapi untuk dibaca manusia). */
export function buildActivationRequest(snapshot: LicenseSnapshot, now: number): string {
  const request: ActivationRequest = {
    format: ACTIVATION_REQUEST_FORMAT,
    product: LICENSE_PRODUCT_ID,
    generatedAt: new Date(now).toISOString(),
    trialId: snapshot.trial?.trialId ?? null,
    licenseId: snapshot.license?.licenseId ?? null,
    note: "Permintaan aktivasi lisensi. Tidak memuat data proyek atau data pribadi.",
  };
  return JSON.stringify(request, null, 2);
}

/** Urai & validasi permintaan; null bila bukan format yang dikenal. */
export function parseActivationRequest(text: string): ActivationRequest | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  if (value.format !== ACTIVATION_REQUEST_FORMAT) return null;
  if (value.product !== LICENSE_PRODUCT_ID) return null;
  if (typeof value.generatedAt !== "string" || Number.isNaN(Date.parse(value.generatedAt))) return null;
  if (value.trialId !== null && typeof value.trialId !== "string") return null;
  if (value.licenseId !== null && typeof value.licenseId !== "string") return null;
  if (typeof value.note !== "string") return null;
  return {
    format: ACTIVATION_REQUEST_FORMAT,
    product: LICENSE_PRODUCT_ID,
    generatedAt: value.generatedAt,
    trialId: value.trialId as string | null,
    licenseId: value.licenseId as string | null,
    note: value.note,
  };
}

/** Bentuk kanonik untuk perbandingan/arsip (tidak ditandatangani). */
export function canonicalActivationRequest(request: ActivationRequest): string {
  return canonicalJson(request);
}
