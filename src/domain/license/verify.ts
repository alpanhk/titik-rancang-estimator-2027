// R2 · Verifikasi tanda tangan lisensi dengan Ed25519.
//
// Pustaka teruji yang dipakai adalah WebCrypto platform (BoringSSL di
// WebView2/Chromium, OpenSSL di Node) — bukan implementasi kripto buatan sendiri.
// Bila platform tidak mendukung Ed25519, aktivasi ditolak dengan pesan jelas;
// trial tetap berjalan dan data pengguna tidak disentuh.
import { base64UrlToBytes, hexToBytes } from "./base64";
import type { EnvelopeParseResult } from "./envelope";
import {
  LICENSE_PRODUCT_ID,
  type LicenseEnvelope,
  type LicenseKeyRegistry,
  type LicensePayload,
  type LicenseProblemCode,
  type LicenseVerifier,
} from "./types";

export type VerifyResult =
  | { ok: true; license: { payload: LicensePayload; envelope: LicenseEnvelope } }
  | { ok: false; code: LicenseProblemCode; message: string };

interface Ed25519Subtle {
  importKey(
    format: "raw",
    keyData: Uint8Array,
    algorithm: { name: "Ed25519" },
    extractable: false,
    keyUsages: ["verify"],
  ): Promise<unknown>;
  verify(algorithm: { name: "Ed25519" }, key: unknown, signature: Uint8Array, data: Uint8Array): Promise<boolean>;
}

/**
 * Verifier Ed25519 berbasis WebCrypto. `subtle` diberikan pemanggil agar modul
 * tetap murni dan dapat diuji (Node: crypto.webcrypto.subtle).
 */
export function webCryptoVerifier(subtle: SubtleCrypto): LicenseVerifier {
  return async (message, signature, publicKey) => {
    const api = subtle as unknown as Ed25519Subtle;
    try {
      const key = await api.importKey("raw", new Uint8Array(publicKey), { name: "Ed25519" }, false, ["verify"]);
      return await api.verify({ name: "Ed25519" }, key, new Uint8Array(signature), new Uint8Array(message));
    } catch {
      // Tanda tangan/kunci tidak sah atau algoritme tidak didukung.
      return false;
    }
  };
}

/**
 * Apakah platform menyediakan WebCrypto Ed25519? Diperiksa lewat importKey
 * percobaan kunci 32 byte; hasilnya hanya untuk pesan UI, bukan keamanan.
 */
export async function ed25519Supported(subtle: SubtleCrypto | null | undefined): Promise<boolean> {
  if (!subtle) return false;
  const api = subtle as unknown as Ed25519Subtle;
  try {
    await api.importKey("raw", new Uint8Array(32), { name: "Ed25519" }, false, ["verify"]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Periksa tanda tangan lalu klaim lisensi. Urutan wajib: kunci dikenal →
 * tanda tangan sah → produk cocok → jenis didukung. Klaim tidak pernah
 * dipercaya sebelum tanda tangan terbukti.
 */
export async function verifyLicense(
  parsed: Extract<EnvelopeParseResult, { ok: true }>,
  registry: LicenseKeyRegistry,
  verifier: LicenseVerifier | null,
): Promise<VerifyResult> {
  const entry = registry[parsed.envelope.keyId];
  if (!entry) {
    return {
      ok: false,
      code: "UNKNOWN_KEY",
      message: `Kunci verifikasi "${parsed.envelope.keyId}" tidak dikenal aplikasi ini.`,
    };
  }
  const publicKey = hexToBytes(entry.publicKeyHex);
  if (!publicKey || publicKey.length !== 32) {
    return { ok: false, code: "UNKNOWN_KEY", message: `Kunci verifikasi "${entry.id}" tidak valid (bukan Ed25519 32 byte).` };
  }
  if (!verifier) {
    return { ok: false, code: "VERIFIER_UNAVAILABLE", message: "Verifikasi tanda tangan tidak tersedia di perangkat ini." };
  }
  const signature = base64UrlToBytes(parsed.envelope.signature);
  if (!signature) return { ok: false, code: "ENVELOPE_FIELD", message: "Tanda tangan lisensi tidak sah." };
  let valid = false;
  try {
    valid = await verifier(parsed.payloadBytes, signature, publicKey);
  } catch {
    return { ok: false, code: "VERIFIER_ERROR", message: "Verifikasi tanda tangan gagal dijalankan pada perangkat ini." };
  }
  if (!valid) {
    return {
      ok: false,
      code: "BAD_SIGNATURE",
      message: `Tanda tangan lisensi tidak cocok dengan kunci "${entry.id}" (berkas mungkin diubah atau rusak).`,
    };
  }
  if (parsed.payload.product !== LICENSE_PRODUCT_ID) {
    return {
      ok: false,
      code: "WRONG_PRODUCT",
      message: `Lisensi ini untuk produk "${parsed.payload.product}", bukan produk ini.`,
    };
  }
  if (parsed.payload.kind !== "lifetime") {
    return {
      ok: false,
      code: "UNSUPPORTED_KIND",
      message: `Jenis lisensi "${parsed.payload.kind}" tidak didukung aplikasi ini (didukung: lifetime).`,
    };
  }
  return { ok: true, license: { payload: parsed.payload, envelope: parsed.envelope } };
}
