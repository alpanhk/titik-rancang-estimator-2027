// R2 · Konversi byte ↔ base64url/hex tanpa objek biner khusus Node (aman di browser & Node).
// Hanya fungsi murni; tidak menyentuh jaringan atau sistem berkas.

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Encode byte ke base64url tanpa padding (format payload/tanda tangan lisensi). */
export function bytesToBase64Url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    const n = (a << 16) | (b << 8) | c;
    out += ALPHABET[(n >> 18) & 63]! + ALPHABET[(n >> 12) & 63]!;
    if (i + 1 < bytes.length) out += ALPHABET[(n >> 6) & 63]!;
    if (i + 2 < bytes.length) out += ALPHABET[n & 63]!;
  }
  return out;
}

/** Decode base64url; null bila karakter/panjang tidak sah (tidak pernah menebak). */
export function base64UrlToBytes(text: string): Uint8Array | null {
  if (typeof text !== "string") return null;
  if (text.length === 0) return new Uint8Array(0);
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  const rem = text.length % 4;
  if (rem === 1) return null; // panjang 1 mod 4 tidak mungkin
  const padded = text + "=".repeat((4 - rem) % 4);
  let bin: string;
  try {
    bin = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    return null;
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** UTF-8 encode teks (payload lisensi selalu JSON UTF-8). */
export function utf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** UTF-8 decode; null bila byte bukan UTF-8 sah. */
export function utf8Text(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

const HEX = "0123456789abcdef";

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += HEX[(b >> 4) & 15]! + HEX[b & 15]!;
  return out;
}

/** Decode hex (kunci publik); null bila ganjil/bukan hex. */
export function hexToBytes(text: string): Uint8Array | null {
  if (typeof text !== "string" || text.length === 0 || text.length % 2 !== 0) return null;
  if (!/^[0-9a-fA-F]+$/.test(text)) return null;
  const out = new Uint8Array(text.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16);
  return out;
}
