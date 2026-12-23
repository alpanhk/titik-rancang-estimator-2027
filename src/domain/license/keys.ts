// R2 · Registri kunci verifikasi PUBLIK.
//
// ATURAN KOMERSIAL (mandat R2):
// - Hanya kunci publik verifikasi yang boleh dibundel ke aplikasi distribusi.
// - Kunci privat TIDAK PERNAH ada di repositori, paket, runner publik atau percakapan;
//   alat penerbit internal berada di area privat terpisah.
// - Kunci uji dibuat saat tes berjalan (node:crypto) dan disuntikkan lewat registry
//   parameter; tidak ada kunci uji yang tertanam di aplikasi.
//
// Menambah kunci produksi = satu entri di bawah ini (material publik, aman di-commit).
import type { LicenseKeyRegistry, LicensePublicKey } from "./types";

/**
 * Semua kunci yang dikenal build ini. HANYA material verifikasi publik yang
 * boleh ditambahkan di sini; kunci privat tidak pernah masuk repositori.
 */
const KNOWN_KEYS: LicensePublicKey[] = [
  // Tambah kunci produksi di sini (material publik saja), contoh bentuk:
  // { id: "tr-prod-1", publicKeyHex: "<hex kunci publik 32 byte>", label: "Penerbit utama", purpose: "production" },
];

/** Saring kunci: build distribusi hanya boleh memakai kunci ber-purpose "production". */
export function productionRegistry(entries: LicensePublicKey[]): LicenseKeyRegistry {
  return registryOf(entries.filter((entry) => entry.purpose === "production"));
}

/** Registry yang dibundel aplikasi distribusi. */
export const LICENSE_PUBLIC_KEYS: LicenseKeyRegistry = productionRegistry(KNOWN_KEYS);

/** Bangun registry dari daftar entri; entri ganda ditolak agar tidak ambigu. */
export function registryOf(entries: LicensePublicKey[]): LicenseKeyRegistry {
  const out: LicenseKeyRegistry = {};
  for (const entry of entries) {
    if (!entry.id) throw new Error("Kunci verifikasi tanpa ID");
    if (out[entry.id]) throw new Error(`Kunci verifikasi ganda: ${entry.id}`);
    out[entry.id] = entry;
  }
  return out;
}
