// A4 · Model tampilan HSD universal untuk panel Database Estimator.
// Berkas ini HANYA berisi logika tampilan/pencarian/pengaman UI. Pemetaan identitas,
// pembacaan TR-HSD/1 dan perhitungan harga memakai API A3 apa adanya dari
// ../domain/universalHsd (universalOf, previewUniversal, applyUniversal) — tidak ada
// aturan identitas/harga yang disalin ke sini.
import type { Project, Resource } from "@/domain/types";
import {
  affectedRowsOf, applyUniversal, getUniversalReference, previewUniversal, universalOf,
  type UniversalEntry, type UniversalOptions, type UniversalPreview, type UniversalPreviewRow,
} from "../domain/universalHsd";

/** Rujukan sumber daya minimal untuk tampilan (Resource penuh atau baris komponen AHSP). */
export interface UniversalResourceRef {
  id: string;
  kind?: Resource["kind"];
  name?: string;
  unit?: string;
}

function asResource(r: UniversalResourceRef): Resource | null {
  if (!r.kind) return null;
  return { id: r.id, kind: r.kind, name: r.name ?? "", unit: r.unit ?? "", price: 0 };
}

/** Kode universal dari mesin A3, atau null bila tidak terbukti/ambigu/belum ada referensi. */
export function universalCodeOf(r: UniversalResourceRef, refs: readonly UniversalEntry[] = getUniversalReference()): { code: string; ref: string } | null {
  const res = asResource(r);
  return res ? universalOf(res, refs) : null;
}

/** Entri referensi yang mendasari kode hasil universalOf (untuk nama/satuan tampilan). */
export function entryOf(r: UniversalResourceRef, refs: readonly UniversalEntry[] = getUniversalReference()): UniversalEntry | null {
  const m = universalCodeOf(r, refs);
  if (!m) return null;
  return refs.find((e) => e.code === m.code && (!r.kind || e.kind === r.kind) && (!r.unit || e.unit === r.unit) && (!r.name || e.name === r.name))
    ?? refs.find((e) => e.code === m.code) ?? null;
}

export interface UniversalTagModel {
  state: "mapped" | "unmapped";
  code: string | null;
  ref: string | null;
  legacyId: string;
  name: string | null;
  unit: string | null;
  context: string | null;
  reason: string | null;
}

/** Data tampilan satu sumber daya: kode universal dan ID lama selalu terpisah. */
export function universalTagModel(r: UniversalResourceRef, refs: readonly UniversalEntry[] = getUniversalReference()): UniversalTagModel {
  const m = universalCodeOf(r, refs);
  const base = { legacyId: r.id };
  if (m) {
    const e = entryOf(r, refs);
    return {
      ...base, state: "mapped", code: m.code, ref: m.ref,
      name: e?.name ?? r.name ?? null, unit: e?.unit ?? r.unit ?? null,
      context: `${e?.kind ?? r.kind ?? "?"} · ${e?.unit ?? r.unit ?? "?"}`, reason: null,
    };
  }
  return {
    ...base, state: "unmapped", code: null, name: null, unit: null,
    context: `${r.kind ?? "?"} · ${r.unit ?? "?"}`,
    ref: null,
    reason: refs.length
      ? "Belum dipetakan: tidak ada padanan identitas (jenis · satuan · nama) yang terbukti dan unik di referensi universal"
      : "Referensi universal A1 belum dipasang — semua sumber daya belum dipetakan",
  };
}

/** Ringkasan cakupan untuk bilah panel (referensi kosong ≠ semua dipetakan). */
export function universalCoverage(refs: readonly UniversalEntry[], resources: UniversalResourceRef[]): { reference: boolean; mapped: number; unmapped: number } {
  const seen = new Set<string>();
  let mapped = 0, unmapped = 0;
  for (const r of resources) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    if (universalCodeOf(r, refs)) mapped++;
    else unmapped++;
  }
  return { reference: refs.length > 0, mapped, unmapped };
}

// ---------- pencarian: titik dipertahankan ----------
export type UniversalTokenKind = "universal-code" | "legacy-id" | "text";
export interface UniversalQueryToken { kind: UniversalTokenKind; text: string }

/**
 * Klasifikasi token pencarian. Kode universal memakai titik (L.04) dan ID lama
 * tidak (L04); titik tidak pernah dibuang sehingga keduanya tidak saling cocok.
 */
export function classifyUniversalToken(t: string): UniversalTokenKind {
  const s = t.trim();
  if (/^[a-z]{1,4}\.\d{1,3}[a-z]?$/i.test(s)) return "universal-code";
  if (/^[a-z]{1,4}\d{1,3}[a-z]?$/i.test(s)) return "legacy-id";
  return "text";
}

export function universalQueryTokens(q: string): UniversalQueryToken[] {
  return q.trim().split(/\s+/).filter(Boolean).map((t) => ({ kind: classifyUniversalToken(t), text: t.toLowerCase() }));
}

function resourceHaystack(r: UniversalResourceRef, refs: readonly UniversalEntry[]): string[] {
  const e = entryOf(r, refs);
  // ID ikut dicari (mis. TRDB:3374:tenaga:3939); kode universal tetap token terpisah.
  return [r.id, r.name ?? "", r.unit ?? "", r.kind ?? "", e?.name ?? "", e?.unit ?? "", e?.kind ?? ""].map((x) => x.toLowerCase());
}

/** Semua token harus cocok pada sumber daya yang sama (AND). */
export function resourceMatchesUniversalTokens(r: UniversalResourceRef, tokens: UniversalQueryToken[], refs: readonly UniversalEntry[] = getUniversalReference()): boolean {
  if (!tokens.length) return true;
  const m = universalCodeOf(r, refs);
  const hay = resourceHaystack(r, refs);
  return tokens.every((t) => {
    if (t.kind === "universal-code") return !!m && m.code.toLowerCase() === t.text;
    if (t.kind === "legacy-id") return r.id.toLowerCase() === t.text;
    return hay.some((h) => h.includes(t.text));
  });
}

export function resourceMatchesUniversalQuery(r: UniversalResourceRef, q: string, refs: readonly UniversalEntry[] = getUniversalReference()): boolean {
  return resourceMatchesUniversalTokens(r, universalQueryTokens(q), refs);
}

/**
 * Pencarian AHSP: komponen AHSP mewarisi pemetaan sumber daya yang sama.
 * Satu komponen harus cocok dengan semua token agar OH tidak tertukar OJ.
 */
export function ahspMatchesUniversalQuery(resources: UniversalResourceRef[], comps: [string, number][], q: string, refs: readonly UniversalEntry[] = getUniversalReference()): boolean {
  const tokens = universalQueryTokens(q);
  if (!tokens.length) return true;
  const byId = new Map(resources.map((r) => [r.id, r]));
  return comps.some(([id]) => {
    const r = byId.get(id);
    return !!r && resourceMatchesUniversalTokens(r, tokens, refs);
  });
}

// ---------- edit HSD internal ----------
/**
 * Satu-satunya jalur edit harga HSD internal dari panel Database.
 * - Nilai tidak sah (NaN/negatif) tidak diterapkan → proyek lama dikembalikan (tanpa langkah undo kosong).
 * - Nilai sama dengan harga buku melepas override; nilai lain menjadi override proyek.
 * - snapshotProyek (pin) tidak pernah disentuh; prioritas override > pin > master tetap milik compute.
 * Pemanggil membungkusnya dengan mutate sehingga tepat satu langkah undo.
 */
export function applyInternalPrice(p: Project, resourceId: string, value: number, bookPrice: number): Project {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return p;
  const next = { ...(p.priceOv ?? {}) };
  if (Math.abs(value - bookPrice) < 0.5) delete next[resourceId];
  else next[resourceId] = value;
  if (next[resourceId] === p.priceOv?.[resourceId]) return p;
  return { ...p, priceOv: next };
}

// ---------- TR-HSD/1: pratinjau, stale, konfirmasi ----------
export function isTrHsdPreviewStale(previewed: Project, current: Project): boolean {
  return previewed !== current;
}

export function rowsSignature(rows: UniversalPreviewRow[]): string {
  return rows.map((r) => [r.id, r.code, r.name, r.unit, r.before === null ? "\u2205" : String(r.before), String(r.after)].join("\u0001")).join("\u0002");
}

export interface PreviewImpact {
  rows: number;
  changed: number;
  missingBefore: number;
  knownBefore: number | null;
  after: number;
  deltaKnown: number | null;
}

/** Dampak harga sumber daya: baris tanpa harga lama dilaporkan terpisah, bukan diisi nol. */
export function previewImpact(rows: UniversalPreviewRow[]): PreviewImpact {
  const changed = rows.filter((r) => r.before === null || r.before !== r.after).length;
  const known = rows.filter((r) => r.before !== null);
  const knownBefore = known.length ? known.reduce((s, r) => s + (r.before as number), 0) : null;
  const after = rows.reduce((s, r) => s + r.after, 0);
  return { rows: rows.length, changed, missingBefore: rows.length - known.length, knownBefore, after, deltaKnown: knownBefore === null ? null : after - knownBefore };
}

/** Jumlah pekerjaan RAB yang memakai satu sumber daya (dampak harga bersama). */
export function affectedCountOf(p: Project, resourceId: string): number {
  return affectedRowsOf(p, resourceId).length;
}

export interface ManualReplaceSummary {
  /** Baris TRDB valid yang hanya tertahan oleh perlindungan harga manual. */
  rows: number;
  /** Sumber daya berbeda yang akan diganti bila opt-in diberikan. */
  resources: number;
  /** Total pekerjaan terdampak (dijumlah per sumber daya). */
  affected: number;
}

/** Ringkasan baris manualBlocked pada pratinjau default untuk opsi UI opt-in. */
export function manualReplaceSummary(preview: UniversalPreview): ManualReplaceSummary {
  const blocked = preview.manualBlocked ?? [];
  return {
    rows: blocked.length,
    resources: new Set(blocked.map((b) => b.id)).size,
    affected: blocked.reduce((s, b) => s + b.affected, 0),
  };
}

export type TrHsdApplyResult = { ok: true; project: Project; preview: UniversalPreview } | { ok: false; reason: string };

/**
 * Gerbang penerapan TR-HSD/1 di sisi UI. Tidak menggantikan validasi A3:
 *  1. konfirmasi eksplisit area/periode/nama/harga,
 *  2. tolak bila proyek berubah sejak pratinjau (revisi stale),
 *  3. tolak galat/konflik, area/periode kosong, pratinjau tanpa baris,
 *  4. periksa ulang dengan previewUniversal pada proyek saat ini; bila isi berubah → minta pratinjau ulang,
 *  5. harga manual hanya boleh diganti bila opt-in `gantiHargaManual` eksplisit (default false)
 *     dan pratinjau yang ditampilkan dibuat dengan opt-in yang sama,
 *  6. baru panggil applyUniversal; hasil identik = bukan keberhasilan.
 * Pemanggil menjalankan fungsi ini DI DALAM mutate agar tepat satu undo.
 */
export function executeTrHsdApply(input: {
  current: Project; previewed: Project; preview: UniversalPreview; text: string; confirmed: boolean; options?: UniversalOptions;
  /** Opt-in eksplisit pengguna untuk mengganti harga manual proyek yang cocok (hanya TRDB valid). Default false. */
  gantiHargaManual?: boolean;
}): TrHsdApplyResult {
  const { current, previewed, preview, text, confirmed, options } = input;
  const gantiHargaManual = input.gantiHargaManual ?? options?.gantiHargaManual ?? false;
  const effOptions: UniversalOptions = { ...(options ?? {}), gantiHargaManual };
  if (!confirmed) return { ok: false, reason: "Konfirmasi area, periode, nama dan harga dulu sebelum menerapkan" };
  if (isTrHsdPreviewStale(previewed, current)) return { ok: false, reason: "Proyek berubah sejak pratinjau — ulangi pratinjau sebelum menerapkan" };
  if (preview.errors.length) return { ok: false, reason: `Berkas ditolak: ${preview.errors.join("; ")}` };
  if (!preview.area.trim() || !preview.period.trim()) return { ok: false, reason: "Area/periode berkas tidak jelas — penerapan ditolak" };
  if (!preview.rows.length) return { ok: false, reason: "Tidak ada baris harga pada pratinjau" };
  if (!preview.rows.some((r) => r.before === null || r.before !== r.after))
    return { ok: false, reason: "Tidak ada perubahan harga (semua baris sama dengan harga berlaku)" };
  let fresh: UniversalPreview;
  try {
    fresh = previewUniversal(current, text, effOptions);
  } catch (e) {
    return { ok: false, reason: `Mesin HSD gagal membaca berkas: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (fresh.manualBlocked?.length)
    return { ok: false, reason: "Harga manual proyek masih dilindungi — centang \"Izinkan ganti harga manual proyek yang cocok\" pada pratinjau bila memang ingin menggantinya" };
  if (fresh.errors.length) return { ok: false, reason: `Berkas ditolak saat diperiksa ulang: ${fresh.errors.join("; ")}` };
  if (fresh.area !== preview.area || fresh.period !== preview.period)
    return { ok: false, reason: "Area/periode berubah sejak pratinjau — ulangi pratinjau" };
  if (rowsSignature(fresh.rows) !== rowsSignature(preview.rows))
    return { ok: false, reason: "Harga/dampak berubah sejak pratinjau — ulangi pratinjau" };
  let next: Project;
  try {
    next = applyUniversal(current, text, effOptions);
  } catch (e) {
    return { ok: false, reason: `Mesin HSD gagal menerapkan: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (next === current) return { ok: false, reason: "Tidak ada perubahan harga diterapkan (harga manual/pin mungkin dilindungi)" };
  if (next.id !== current.id) return { ok: false, reason: "Mesin mengembalikan proyek berbeda — penerapan ditolak" };
  return { ok: true, project: next, preview: fresh };
}
