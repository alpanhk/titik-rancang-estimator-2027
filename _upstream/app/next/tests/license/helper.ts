// R2 · Helper uji lisensi: kredensial UJI terisolasi dibuat saat tes berjalan.
// Tidak ada kunci privat yang disimpan di repo; kunci hidup hanya di memori proses tes.
import { generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import { bytesToBase64Url, bytesToHex, utf8Bytes } from "../../src/domain/license/base64";
import { canonicalJson } from "../../src/domain/license/envelope";
import type {
  LicenseKeyRegistry,
  LicensePayload,
  LicenseStorage,
  LicenseVerifier,
} from "../../src/domain/license/types";

export interface TestKey {
  id: string;
  publicKeyHex: string;
  publicKey: KeyObject;
  privateKey: KeyObject;
}

/** Buat pasangan kunci Ed25519 baru untuk satu tes (tidak pernah ditulis ke disk). */
export function makeTestKey(id = "tr-test-1"): TestKey {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" }) as Buffer;
  const raw = der.subarray(der.length - 32);
  return { id, publicKeyHex: bytesToHex(new Uint8Array(raw)), publicKey, privateKey };
}

export function registryFor(...keys: TestKey[]): LicenseKeyRegistry {
  return Object.fromEntries(
    keys.map((k) => [k.id, { id: k.id, publicKeyHex: k.publicKeyHex, label: `Uji ${k.id}`, purpose: "test" as const }]),
  );
}

/** Payload lisensi sintetis yang sah. */
export function testPayload(over: Partial<LicensePayload> = {}): LicensePayload {
  return {
    v: 1,
    product: "titik-rancang-estimator",
    kind: "lifetime",
    licenseId: "TR-UJI-0001",
    issuedAt: "2026-12-01T00:00:00.000Z",
    customer: { name: "Pengguna Uji", organization: "PT Uji Sintetis" },
    seats: 1,
    ...over,
  };
}

/** Tanda tangani payload dan hasilkan teks berkas lisensi (amplop JSON). */
export function licenseText(key: TestKey, over: Partial<LicensePayload> = {}): string {
  const bytes = utf8Bytes(canonicalJson(testPayload(over)));
  const signature = sign(null, bytes, key.privateKey);
  return JSON.stringify({
    format: "tr-license/1",
    keyId: key.id,
    payload: bytesToBase64Url(bytes),
    signature: bytesToBase64Url(new Uint8Array(signature)),
  });
}

/** Verifier uji memakai kunci privat/publik yang sama dengan penanda tangan. */
export function testVerifier(...keys: TestKey[]): LicenseVerifier {
  return async (message, signature, publicKey) => {
    const hex = bytesToHex(publicKey);
    const key = keys.find((k) => k.publicKeyHex === hex);
    if (!key) return false;
    try {
      return verify(null, message, key.publicKey, signature);
    } catch {
      return false;
    }
  };
}

export interface MemoryStorage extends LicenseStorage {
  map: Map<string, string>;
  /** Simulasi kuota penuh pada kunci tertentu. */
  failKeys: Set<string>;
}

export function memoryStorage(initial: Record<string, string> = {}): MemoryStorage {
  const map = new Map(Object.entries(initial));
  const failKeys = new Set<string>();
  return {
    map,
    failKeys,
    getItem(key) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key, value) {
      if (failKeys.has(key)) throw new Error(`QuotaExceededError (uji): ${key}`);
      map.set(key, value);
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

export interface FakeClock {
  now(): number;
  set(value: number): void;
  advance(ms: number): void;
}

export function fakeClock(start: number): FakeClock {
  let value = start;
  return {
    now: () => value,
    set: (v) => {
      value = v;
    },
    advance: (ms) => {
      value += ms;
    },
  };
}

export const T0 = Date.parse("2026-12-19T08:00:00.000Z");
export const DAY = 24 * 60 * 60 * 1000;

/** Urutan ID trial deterministik untuk tes. */
export function trialIds(prefix = "trial"): () => string {
  let n = 0;
  return () => `${prefix}-${String(++n).padStart(4, "0")}`;
}
