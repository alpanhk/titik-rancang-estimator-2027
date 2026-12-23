// A16 · Model masukan pengguna untuk laporan 10 (biaya operasi alat) dan 11 (rincian SMKK).
// Disimpan pada Project lewat module augmentation; types.ts TIDAK diubah.
// Modul ini murni (tanpa React/UI) agar dapat diuji dan dipakai laporan maupun panel.
import type { Project } from "./types";

export type KelompokKomponen = "kepemilikan" | "operasi";

/** Satu komponen biaya per jam. `koefisien`/`harga` sengaja undefined bila belum diisi (bukan 0). */
export interface AlatKomponen {
  id: string;
  kelompok: KelompokKomponen;
  nama: string;
  satuan: string;
  koefisien?: number;
  harga?: number;
}

/** Satu peralatan dengan jam pakai dan komponen kepemilikan/operasi. */
export interface AlatOperasiEntry {
  id: string;
  kode: string;
  nama: string;
  satuan: string;
  /** Jam pakai; undefined = belum diisi (tidak diganti 0), wajib > 0 agar laporan bernilai. */
  jam?: number;
  komponen: AlatKomponen[];
  catatan?: string;
}

/** Satu baris rincian biaya SMKK (kategori bebas milik pengguna, bukan daftar resmi karangan). */
export interface SmkkBaris {
  id: string;
  kategori: string;
  uraian: string;
  satuan: string;
  koefisien?: number;
  harga?: number;
}

export interface AlatSmkkData {
  alat: AlatOperasiEntry[];
  smkk: SmkkBaris[];
}

declare module "./types" {
  interface Project {
    /** A16: masukan pengguna biaya operasi alat & rincian SMKK (opsional, tidak dihitung compute()). */
    alatSmkk?: AlatSmkkData;
  }
}

// ---------- ID lokal (tanpa impor store UI) ----------
let idSeq = 0;
const newId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${(++idSeq).toString(36)}`;

export function komponenBaru(kelompok: KelompokKomponen): AlatKomponen {
  return { id: newId(kelompok === "kepemilikan" ? "KP" : "OP"), kelompok, nama: "", satuan: "" };
}

export function barisAlatBaru(): AlatOperasiEntry {
  return { id: newId("AL"), kode: "", nama: "", satuan: "", komponen: [] };
}

export function barisSmkkBaru(): SmkkBaris {
  return { id: newId("SM"), kategori: "", uraian: "", satuan: "" };
}

export const emptyAlatSmkk = (): AlatSmkkData => ({ alat: [], smkk: [] });

// ---------- Baca data proyek dengan pertahanan runtime ----------
const asText = (v: unknown): string => (typeof v === "string" ? v : "");
const asNum = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function normKomponen(raw: unknown, i: number): AlatKomponen {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    id: asText(o.id) || `K-${i}`,
    kelompok: o.kelompok === "kepemilikan" ? "kepemilikan" : "operasi",
    nama: asText(o.nama),
    satuan: asText(o.satuan),
    koefisien: asNum(o.koefisien),
    harga: asNum(o.harga),
  };
}

function normAlat(raw: unknown, i: number): AlatOperasiEntry {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    id: asText(o.id) || `A-${i}`,
    kode: asText(o.kode),
    nama: asText(o.nama),
    satuan: asText(o.satuan),
    jam: asNum(o.jam),
    komponen: Array.isArray(o.komponen) ? o.komponen.map(normKomponen) : [],
    ...(asText(o.catatan) ? { catatan: asText(o.catatan) } : {}),
  };
}

function normSmkk(raw: unknown, i: number): SmkkBaris {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    id: asText(o.id) || `S-${i}`,
    kategori: asText(o.kategori),
    uraian: asText(o.uraian),
    satuan: asText(o.satuan),
    koefisien: asNum(o.koefisien),
    harga: asNum(o.harga),
  };
}

/** Data masukan proyek; selalu berbentuk sah walau medan kosong/rusak sebagian. */
export function bacaAlatSmkk(p: Project | null | undefined): AlatSmkkData {
  const raw: unknown = p?.alatSmkk;
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    alat: Array.isArray(o.alat) ? o.alat.map(normAlat) : [],
    smkk: Array.isArray(o.smkk) ? o.smkk.map(normSmkk) : [],
  };
}

/**
 * Validator untuk jalur impor berkas proyek (dipanggil pemilik state/project.ts).
 * undefined = tidak ada data; string = ditolak utuh dengan alasan (tidak dibuang diam-diam).
 */
export function parseAlatSmkk(raw: unknown): AlatSmkkData | string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) return "alatSmkk rusak: bukan objek — impor ditolak";
  const o = raw as Record<string, unknown>;
  if (o.alat !== undefined && !Array.isArray(o.alat)) return "alatSmkk.alat rusak: bukan daftar — impor ditolak";
  if (o.smkk !== undefined && !Array.isArray(o.smkk)) return "alatSmkk.smkk rusak: bukan daftar — impor ditolak";
  const alat = (o.alat ?? []) as unknown[];
  const smkk = (o.smkk ?? []) as unknown[];
  for (let i = 0; i < alat.length; i++) {
    const e = alat[i];
    if (!e || typeof e !== "object") return `alatSmkk.alat ke-${i + 1}: bukan objek — impor ditolak`;
    const r = e as Record<string, unknown>;
    if (!Array.isArray(r.komponen)) return `alatSmkk.alat ke-${i + 1}: komponen bukan daftar — impor ditolak`;
    for (const k of ["id", "kode", "nama", "satuan"] as const)
      if (r[k] !== undefined && typeof r[k] !== "string") return `alatSmkk.alat ke-${i + 1}: ${k} bukan teks — impor ditolak`;
    if (r.jam !== undefined && !(typeof r.jam === "number" && Number.isFinite(r.jam) && r.jam >= 0))
      return `alatSmkk.alat ke-${i + 1}: jam tidak sah — impor ditolak`;
    for (let j = 0; j < r.komponen.length; j++) {
      const kr = r.komponen[j];
      if (!kr || typeof kr !== "object") return `alatSmkk.alat ke-${i + 1} komponen ke-${j + 1}: bukan objek — impor ditolak`;
      const k = kr as Record<string, unknown>;
      if (k.kelompok !== undefined && k.kelompok !== "kepemilikan" && k.kelompok !== "operasi")
        return `alatSmkk.alat ke-${i + 1} komponen ke-${j + 1}: kelompok tidak dikenal — impor ditolak`;
      for (const f of ["koefisien", "harga"] as const)
        if (k[f] !== undefined && !(typeof k[f] === "number" && Number.isFinite(k[f]) && (k[f] as number) >= 0))
          return `alatSmkk.alat ke-${i + 1} komponen ke-${j + 1}: ${f} tidak sah — impor ditolak`;
    }
  }
  for (let i = 0; i < smkk.length; i++) {
    const e = smkk[i];
    if (!e || typeof e !== "object") return `alatSmkk.smkk ke-${i + 1}: bukan objek — impor ditolak`;
    const r = e as Record<string, unknown>;
    for (const f of ["koefisien", "harga"] as const)
      if (r[f] !== undefined && !(typeof r[f] === "number" && Number.isFinite(r[f]) && (r[f] as number) >= 0))
        return `alatSmkk.smkk ke-${i + 1}: ${f} tidak sah — impor ditolak`;
  }
  return {
    alat: alat.map(normAlat),
    smkk: smkk.map(normSmkk),
  };
}

// ---------- Validasi & hitung ----------
const angkaSah = (v: number | undefined): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const angkaMasalah = (label: string, v: number | undefined): string | null => {
  if (v === undefined) return `${label} belum diisi`;
  if (!Number.isFinite(v)) return `${label} bukan angka yang sah`;
  if (v < 0) return `${label} negatif (tidak sah)`;
  return null;
};

export interface KomponenHitung {
  k: AlatKomponen;
  /** null = belum dapat dihitung (ada isian kurang), BUKAN 0. */
  jumlah: number | null;
  issues: string[];
}

export interface AlatEntryHitung {
  entry: AlatOperasiEntry;
  komponen: KomponenHitung[];
  kepemilikanPerJam: number;
  operasiPerJam: number;
  totalPerJam: number;
  totalBiaya: number;
  issues: string[];
  lengkap: boolean;
}

export function hitungAlatEntry(entry: AlatOperasiEntry): AlatEntryHitung {
  const issues: string[] = [];
  if (!entry.nama.trim()) issues.push("nama peralatan belum diisi");
  if (!entry.satuan.trim()) issues.push("satuan peralatan belum diisi");
  const jamMasalah = angkaMasalah("jam pakai", entry.jam);
  if (jamMasalah) issues.push(jamMasalah);
  else if (entry.jam === 0) issues.push("jam pakai 0 — total biaya alat 0");
  if (entry.komponen.length === 0) issues.push("belum ada komponen biaya (kepemilikan/operasi)");
  const komponen: KomponenHitung[] = entry.komponen.map((k, i) => {
    const ki: string[] = [];
    if (!k.nama.trim()) ki.push(`komponen ke-${i + 1}: nama belum diisi`);
    if (!k.satuan.trim()) ki.push(`komponen ke-${i + 1}: satuan belum diisi`);
    const kMasalah = angkaMasalah(`komponen ke-${i + 1} (${k.nama || "tanpa nama"}) koefisien`, k.koefisien);
    if (kMasalah) ki.push(kMasalah);
    const hMasalah = angkaMasalah(`komponen ke-${i + 1} (${k.nama || "tanpa nama"}) harga`, k.harga);
    if (hMasalah) ki.push(hMasalah);
    const jumlah = angkaSah(k.koefisien) && angkaSah(k.harga) ? k.koefisien * k.harga : null;
    return { k, jumlah, issues: ki };
  });
  for (const k of komponen) issues.push(...k.issues);
  const jumlahOf = (kel: KelompokKomponen): number =>
    komponen.reduce((s, x) => s + (x.k.kelompok === kel && x.jumlah !== null ? x.jumlah : 0), 0);
  const kepemilikanPerJam = jumlahOf("kepemilikan");
  const operasiPerJam = jumlahOf("operasi");
  const totalPerJam = kepemilikanPerJam + operasiPerJam;
  if (!issues.length && totalPerJam === 0) issues.push("total per jam 0 — isi koefisien dan harga komponen");
  return {
    entry,
    komponen,
    kepemilikanPerJam,
    operasiPerJam,
    totalPerJam,
    totalBiaya: angkaSah(entry.jam) ? entry.jam * totalPerJam : 0,
    issues,
    lengkap: issues.length === 0,
  };
}

export interface AlatRingkas {
  entries: AlatEntryHitung[];
  issues: string[];
  totalBiaya: number;
  /** Semua baris lengkap dan total > 0. */
  lengkap: boolean;
  adaData: boolean;
}

export function ringkasAlat(data: AlatSmkkData): AlatRingkas {
  const entries = data.alat.map(hitungAlatEntry);
  const issues = entries.flatMap((e, i) => e.issues.map((x) => `Alat ${i + 1}${e.entry.nama ? ` (${e.entry.nama})` : ""}: ${x}`));
  const totalBiaya = entries.reduce((s, e) => s + e.totalBiaya, 0);
  const adaData = entries.length > 0;
  if (adaData && entries.every((e) => e.lengkap) && totalBiaya <= 0) issues.push("total biaya operasi alat 0");
  return { entries, issues, totalBiaya, lengkap: adaData && entries.every((e) => e.lengkap) && totalBiaya > 0, adaData };
}

export interface SmkkBarisHitung {
  baris: SmkkBaris;
  /** null = belum dapat dihitung, BUKAN 0. */
  jumlah: number | null;
  issues: string[];
}

export interface SmkkRingkas {
  rows: SmkkBarisHitung[];
  perKategori: { kategori: string; total: number }[];
  total: number;
  issues: string[];
  lengkap: boolean;
  adaData: boolean;
}

export function hitungSmkkBaris(baris: SmkkBaris): SmkkBarisHitung {
  const issues: string[] = [];
  if (!baris.kategori.trim()) issues.push("kategori belum diisi");
  if (!baris.uraian.trim()) issues.push("uraian belum diisi");
  if (!baris.satuan.trim()) issues.push("satuan belum diisi");
  const kMasalah = angkaMasalah("koefisien", baris.koefisien);
  if (kMasalah) issues.push(kMasalah);
  const hMasalah = angkaMasalah("harga satuan", baris.harga);
  if (hMasalah) issues.push(hMasalah);
  const jumlah = angkaSah(baris.koefisien) && angkaSah(baris.harga) ? baris.koefisien * baris.harga : null;
  return { baris, jumlah, issues };
}

export function ringkasSmkk(rows: SmkkBaris[]): SmkkRingkas {
  const hit = rows.map(hitungSmkkBaris);
  const issues = hit.flatMap((r, i) => r.issues.map((x) => `SMKK baris ${i + 1}${r.baris.uraian ? ` (${r.baris.uraian})` : ""}: ${x}`));
  const total = hit.reduce((s, r) => s + (r.jumlah ?? 0), 0);
  const byKat = new Map<string, number>();
  for (const r of hit) {
    if (r.jumlah === null) continue;
    const kat = r.baris.kategori.trim() || "(tanpa kategori)";
    byKat.set(kat, (byKat.get(kat) ?? 0) + r.jumlah);
  }
  const perKategori = [...byKat.entries()].map(([kategori, t]) => ({ kategori, total: t })).sort((a, b) => a.kategori.localeCompare(b.kategori));
  const adaData = hit.length > 0;
  if (adaData && hit.every((r) => !r.issues.length) && total <= 0) issues.push("total biaya SMKK 0");
  return { rows: hit, perKategori, total, issues, lengkap: adaData && hit.every((r) => !r.issues.length) && total > 0, adaData };
}
