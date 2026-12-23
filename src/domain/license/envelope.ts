// R2 · Parsing & validasi struktur berkas lisensi (amplop + payload).
// Tanda tangan TIDAK diperiksa di sini; lihat verify.ts. Urutannya sengaja:
// struktur amplop → decode payload → skema payload, baru verifikasi tanda tangan,
// lalu klaim (produk/jenis). Dengan begitu data tak bertanda tangan tidak pernah
// dipercaya sebagai lisensi sah.
import { base64UrlToBytes, utf8Text } from "./base64";
import {
  LICENSE_FORMAT,
  LICENSE_PAYLOAD_VERSION,
  type LicenseCustomer,
  type LicenseEnvelope,
  type LicensePayload,
  type LicenseProblemCode,
} from "./types";

export type EnvelopeParseResult =
  | { ok: true; envelope: LicenseEnvelope; payloadBytes: Uint8Array; payload: LicensePayload }
  | { ok: false; code: LicenseProblemCode; message: string };

/** Panjang maksimum berkas lisensi yang wajar dibaca (JSON kecil). */
export const MAX_LICENSE_BYTES = 64 * 1024;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const MAX_TEXT = 200;

function cleanText(value: unknown, max = MAX_TEXT): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > max) return null;
  // Teks tampilan tidak boleh memuat karakter kontrol (termasuk newline).
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return null;
  }
  return text;
}

function customerOf(value: unknown): LicenseCustomer | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) return null;
  const out: LicenseCustomer = {};
  if (value.name !== undefined) {
    const name = cleanText(value.name);
    if (!name) return null;
    out.name = name;
  }
  if (value.organization !== undefined) {
    const org = cleanText(value.organization);
    if (!org) return null;
    out.organization = org;
  }
  return out;
}

/** Validasi bentuk payload setelah JSON berhasil diurai. */
export function validatePayload(value: unknown): { ok: true; payload: LicensePayload } | { ok: false; code: LicenseProblemCode; message: string } {
  if (!isRecord(value)) return { ok: false, code: "PAYLOAD_SCHEMA", message: "Isi lisensi bukan objek JSON." };
  if (value.v !== LICENSE_PAYLOAD_VERSION) {
    return {
      ok: false,
      code: "UNSUPPORTED_VERSION",
      message: `Versi isi lisensi ${String(value.v)} tidak didukung aplikasi ini (didukung: ${LICENSE_PAYLOAD_VERSION}).`,
    };
  }
  const product = cleanText(value.product);
  if (!product) return { ok: false, code: "PAYLOAD_SCHEMA", message: "Isi lisensi tidak menyebut produk." };
  const kind = cleanText(value.kind, 32);
  if (!kind) return { ok: false, code: "PAYLOAD_SCHEMA", message: "Isi lisensi tidak menyebut jenis lisensi." };
  const licenseId = cleanText(value.licenseId, 128);
  if (!licenseId) return { ok: false, code: "PAYLOAD_SCHEMA", message: "Isi lisensi tidak memiliki ID lisensi yang sah." };
  const issuedAt = cleanText(value.issuedAt, 40);
  if (!issuedAt || Number.isNaN(Date.parse(issuedAt))) {
    return { ok: false, code: "PAYLOAD_SCHEMA", message: "Tanggal terbit lisensi tidak sah." };
  }
  const customer = customerOf(value.customer);
  if (customer === null) return { ok: false, code: "PAYLOAD_SCHEMA", message: "Identitas pelanggan pada lisensi tidak sah." };
  if (value.seats !== undefined) {
    const seats = value.seats;
    if (typeof seats !== "number" || !Number.isInteger(seats) || seats < 1 || seats > 10_000) {
      return { ok: false, code: "PAYLOAD_SCHEMA", message: "Jumlah seat lisensi tidak sah." };
    }
  }
  if (value.features !== undefined) {
    if (!Array.isArray(value.features) || value.features.length > 64 || value.features.some((f) => !cleanText(f, 64))) {
      return { ok: false, code: "PAYLOAD_SCHEMA", message: "Daftar fitur lisensi tidak sah." };
    }
  }
  if (value.note !== undefined && !cleanText(value.note, 500)) {
    return { ok: false, code: "PAYLOAD_SCHEMA", message: "Catatan lisensi tidak sah." };
  }
  const payload: LicensePayload = { v: LICENSE_PAYLOAD_VERSION, product, kind, licenseId, issuedAt };
  if (customer) payload.customer = customer;
  if (value.seats !== undefined) payload.seats = value.seats as number;
  if (value.features !== undefined) payload.features = (value.features as string[]).map((f) => f.trim());
  if (value.note !== undefined) payload.note = (value.note as string).trim();
  return { ok: true, payload };
}

/**
 * Urai teks berkas lisensi. Tidak pernah melempar; semua kegagalan berbentuk
 * kode + pesan Indonesia yang dapat ditampilkan.
 */
export function parseLicenseText(text: string): EnvelopeParseResult {
  if (typeof text !== "string" || !text.trim()) {
    return { ok: false, code: "ENVELOPE_JSON", message: "Berkas lisensi kosong." };
  }
  if (utf8Text(new TextEncoder().encode(text)) === null) {
    return { ok: false, code: "ENVELOPE_JSON", message: "Berkas lisensi bukan teks UTF-8 yang sah." };
  }
  if (new TextEncoder().encode(text).length > MAX_LICENSE_BYTES) {
    return { ok: false, code: "ENVELOPE_FIELD", message: `Berkas lisensi melebihi batas ${MAX_LICENSE_BYTES} byte.` };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, code: "ENVELOPE_JSON", message: "Berkas lisensi bukan JSON yang sah (berkas mungkin rusak)." };
  }
  if (!isRecord(raw)) return { ok: false, code: "ENVELOPE_JSON", message: "Berkas lisensi harus berupa objek JSON." };
  const format = raw.format;
  if (format !== LICENSE_FORMAT) {
    return {
      ok: false,
      code: "ENVELOPE_FORMAT",
      message: typeof format === "string"
        ? `Format berkas "${format}" bukan format lisensi yang dikenal (${LICENSE_FORMAT}).`
        : "Berkas tidak memiliki penanda format lisensi.",
    };
  }
  const keyId = cleanText(raw.keyId, 64);
  if (!keyId) return { ok: false, code: "ENVELOPE_FIELD", message: "Berkas lisensi tidak memiliki keyId yang sah." };
  if (typeof raw.payload !== "string" || typeof raw.signature !== "string") {
    return { ok: false, code: "ENVELOPE_FIELD", message: "Berkas lisensi tidak memiliki payload/tanda tangan." };
  }
  const payloadBytes = base64UrlToBytes(raw.payload);
  if (!payloadBytes) return { ok: false, code: "PAYLOAD_ENCODING", message: "Payload lisensi bukan base64url yang sah." };
  const signature = base64UrlToBytes(raw.signature);
  if (!signature || signature.length !== 64) {
    return { ok: false, code: "ENVELOPE_FIELD", message: "Tanda tangan lisensi tidak sah (harus 64 byte Ed25519)." };
  }
  const payloadText = utf8Text(payloadBytes);
  if (payloadText === null) return { ok: false, code: "PAYLOAD_ENCODING", message: "Payload lisensi bukan UTF-8 yang sah." };
  let payloadRaw: unknown;
  try {
    payloadRaw = JSON.parse(payloadText);
  } catch {
    return { ok: false, code: "PAYLOAD_JSON", message: "Payload lisensi bukan JSON yang sah." };
  }
  const valid = validatePayload(payloadRaw);
  if (!valid.ok) return valid;
  return {
    ok: true,
    envelope: { format: LICENSE_FORMAT, keyId, payload: raw.payload, signature: raw.signature },
    payloadBytes,
    payload: valid.payload,
  };
}

/** Serialisasi JSON kanonik (kunci terurut, tanpa spasi) untuk penerbit/uji. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Angka tidak terhingga tidak dapat dikanonikalisasi");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  throw new Error(`Tipe tidak dapat dikanonikalisasi: ${typeof value}`);
}
