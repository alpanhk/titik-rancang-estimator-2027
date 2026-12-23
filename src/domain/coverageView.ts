// Domain ringkasan cakupan wilayah (agen 2 · P2) — murni, tanpa React/IPC.
// Kontrak: koordinasi/api-2.md bagian P2. Angka cakupan bersifat administratif:
// tidak pernah menjadi bukti harga tersedia dan tidak pernah menjadi harga.
import type { Project } from "./types";

export interface CoverageRegion {
  code: string;
  name: string;
  official: number | null;
  market: number | null;
  complete: number | null;
  missing: number | null;
  stale: number | null;
}

export interface CoverageParseResult {
  regions: CoverageRegion[];
  duplicates: string[];
  errors: string[];
  total: number;
}

const NUM_FIELDS = ["official", "market", "complete", "missing", "stale"] as const;
const isCount = (v: unknown): v is number | null =>
  v === null || (typeof v === "number" && Number.isFinite(v) && v >= 0);

/**
 * Urai ringkasan cakupan agen 3: `{schema:"r2-coverage/1",regions:[…]}`.
 * Angka wajib `number|null` (null = belum diketahui, dipertahankan null — bukan nol).
 * Entri tidak sah dilaporkan per entri dan dilewati; duplikat kode dicatat (pertama menang).
 */
export function parseCoverageReport(input: unknown): CoverageParseResult {
  const out: CoverageParseResult = { regions: [], duplicates: [], errors: [], total: 0 };
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    out.errors.push("Laporan cakupan bukan objek JSON");
    return out;
  }
  const root = input as Record<string, unknown>;
  out.total = Array.isArray(root.regions) ? root.regions.length : 0;
  if (root.schema !== "r2-coverage/1") {
    out.errors.push(`Skema laporan "${String(root.schema ?? "")}" tidak didukung (wajib r2-coverage/1)`);
    return out;
  }
  if (!Array.isArray(root.regions)) {
    out.errors.push("Laporan cakupan tidak memiliki daftar regions");
    return out;
  }
  const seen = new Set<string>();
  root.regions.forEach((raw, i) => {
    const at = `Wilayah #${i + 1}`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) { out.errors.push(`${at} bukan objek`); return; }
    const r = raw as Record<string, unknown>;
    if (typeof r.code !== "string" || !r.code.trim()) { out.errors.push(`${at}: code kosong/tidak string`); return; }
    if (typeof r.name !== "string" || !r.name.trim()) { out.errors.push(`${at}: name kosong/tidak string`); return; }
    for (const f of NUM_FIELDS) {
      if (!isCount(r[f])) { out.errors.push(`${at}: field "${f}" harus number|null (>=0)`); return; }
    }
    const code = r.code.trim();
    if (seen.has(code)) {
      out.duplicates.push(code);
      out.errors.push(`${at}: duplikat code "${code}" dilewati (pertama menang)`);
      return;
    }
    seen.add(code);
    out.regions.push({
      code, name: r.name.trim(),
      official: r.official as number | null, market: r.market as number | null,
      complete: r.complete as number | null, missing: r.missing as number | null, stale: r.stale as number | null,
    });
  });
  return out;
}

const norm = (s: string) => s.trim().toLowerCase();
const missingRank = (r: CoverageRegion) => (r.missing === null ? -1 : r.missing);

/**
 * Prioritaskan wilayah yang cocok dengan konteks proyek aktif (lokasi / sumber harga
 * proyek): cocok dulu, lalu hilang terbanyak; angka tak diketahui selalu terakhir.
 * Ini urutan tampil saja — bukan klaim harga ada di wilayah mana pun.
 */
export function rankCoverageForProject(regions: CoverageRegion[], p: Project | null | undefined): CoverageRegion[] {
  if (!regions.length) return [];
  const hint = norm([p?.info?.lokasi ?? "", p?.info?.sumberHarga ?? ""].join(" "));
  const matches = (r: CoverageRegion) =>
    !!hint && (hint.includes(norm(r.name)) || hint.includes(norm(r.code)) || norm(r.name).includes(hint) && hint.length >= 3);
  return [...regions].sort((a, b) => {
    const ma = matches(a) ? 0 : 1;
    const mb = matches(b) ? 0 : 1;
    if (ma !== mb) return ma - mb;
    if (missingRank(b) !== missingRank(a)) return missingRank(b) - missingRank(a);
    return a.name.localeCompare(b.name);
  });
}

/**
 * Peringatan jujur dari satu baris cakupan: cakupan administratif resmi/pasar bukan
 * bukti harga tersedia; null berarti belum diketahui (bukan nol); stale berarti usang.
 */
export function coverageWarnings(r: CoverageRegion): string[] {
  const warns: string[] = [];
  if (r.complete === 0 || r.complete === null || r.market === null || (r.missing !== null && r.missing > 0))
    warns.push("Cakupan administratif bukan bukti harga tersedia — periksa observasi wilayah ini di penjelajah sebelum mengandalkan harga");
  if (NUM_FIELDS.some((f) => r[f] === null))
    warns.push("Sebagian angka cakupan belum diketahui (null) — jangan ditafsirkan sebagai nol");
  if ((r.stale ?? 0) > 0)
    warns.push(`${r.stale} entri kedaluwarsa menurut ringkasan — periksa tanggal observasi`);
  return warns;
}

/**
 * Nasihat saat wilayah pilihan berubah: wilayah tujuan yang belum lengkap/tak diketahui
 * meminta pilihan eksplisit pengguna; harga wilayah sebelumnya tidak ikut berpindah.
 */
export function regionChangeAdvice(next: CoverageRegion | null | undefined, prevCode: string): string | null {
  if (!next) return null;
  if (norm(next.code) === norm(prevCode)) return null;
  const incomplete =
    next.market === null || next.complete === null || next.missing === null || (next.missing !== null && next.missing > 0);
  if (!incomplete) return null;
  return `Wilayah beralih ke ${next.name} (${next.code}) yang belum lengkap menurut ringkasan cakupan — minta pilihan eksplisit pengguna untuk wilayah ini; harga wilayah sebelumnya tidak dipakai untuk ${next.name}`;
}

/** Cari baris cakupan untuk kode/nama wilayah katalog (cocok persis ternormalisasi, lalu mengandung). */
export function findCoverage(regions: CoverageRegion[], regionText: string): CoverageRegion | null {
  const q = norm(regionText ?? "");
  if (!q) return null;
  return (
    regions.find((r) => norm(r.code) === q || norm(r.name) === q) ??
    regions.find((r) => norm(r.name).includes(q) || q.includes(norm(r.name)) || norm(r.code).includes(q)) ??
    null
  );
}
