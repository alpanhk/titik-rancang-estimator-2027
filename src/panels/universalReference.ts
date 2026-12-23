// A4 · Pemasangan referensi universal A1 ke mesin A3 (satu kali, idempoten).
// JSON `@/data/ahspUniversal.json` adalah data A1 apa adanya; modul ini tidak mengubah,
// menambah atau mengarang entri. Bila berkas belum ada, impor statis ini memang gagal
// dengan sengaja agar integrasi tidak diam-diam memakai referensi palsu.
import universalRowsJson from "@/data/ahspUniversal.json";
import { getUniversalReference, setUniversalReference, type UniversalEntry } from "@/domain/universalHsd";

let installed = false;
let installErrors: string[] = [];

/**
 * Pasang JSON A1 ke mesin A3 sekali. Mengembalikan galat validasi A3 (entri yang
 * dikarantina), bukan menutupinya. Tidak menulis berkas/data apa pun.
 */
export function ensureUniversalReference(): string[] {
  if (!installed) {
    installed = true;
    installErrors = setUniversalReference(universalRowsJson);
  }
  return installErrors;
}

/** Referensi A1 yang terpasang; memastikan instalasi sekali sebelum dibaca. */
export function reference(): readonly UniversalEntry[] {
  ensureUniversalReference();
  return getUniversalReference();
}
