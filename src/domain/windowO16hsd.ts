// O16 · jembatan HSD untuk sinkronisasi antarjendela.
//
// HSD (harga satuan dasar) diterapkan sebagai SATU perintah deterministik di atas
// proyek otoritas terkini, bukan di atas salinan basi jendela pengirim. Klaim harga
// (`price:<resourceId>`) ikut pada intent sehingga dua jendela yang mengubah harga
// sumber daya sama dari dasar yang sama terdeteksi sebagai konflik, bukan saling timpa.
import { applyUniversal, previewUniversal } from "./universalHsd";
import type { Project } from "./types";
import { o16Target, O16_HSD_COMMAND, O16_MAX_PRICE_CLAIMS, O16_MAX_TARGETS, O16_MAX_TEXT, type O16Command, type O16Json, type O16PriceClaim, o16IsRecord } from "./windowO16";

export interface O16HsdOptions {
  /** Waktu jejak harga (ISO). Kosong = tidak diisi (fungsi domain tetap murni). */
  at?: string;
  /** Izinkan ganti harga manual proyek untuk baris TRDB valid (opt-in eksplisit UI). */
  gantiHargaManual?: boolean;
}

export interface O16HsdPlan {
  ok: boolean;
  errors: string[];
  command?: O16Command;
  targets: string[];
  priceClaims: O16PriceClaim[];
  totalBefore: number;
  totalAfter: number | null;
  area: string;
  period: string;
}

/** Opsi HSD yang aman dikirim: hanya bidang yang dikenal, tanpa referensi fungsi. */
export function hsdOptionsJson(options?: O16HsdOptions): { at?: string; gantiHargaManual?: boolean } {
  const out: { at?: string; gantiHargaManual?: boolean } = {};
  const at = options?.at;
  if (typeof at === "string") out.at = at;
  const ganti = options?.gantiHargaManual;
  if (typeof ganti === "boolean") out.gantiHargaManual = ganti;
  return out;
}

/**
 * Pratinjau dokumen HSD pada proyek saat ini dan susun intent.
 * Gagal = tidak ada perintah yang dibuat (tidak ada penerapan setengah).
 */
export function planHsd(project: Project, text: string, options?: O16HsdOptions): O16HsdPlan {
  const opts = hsdOptionsJson(options);
  const preview = previewUniversal(project, text, opts);
  const errors = [...preview.errors];
  const changed = preview.rows.filter((r) => r.before !== r.after);
  const targets = changed.map((r) => o16Target("price", r.id));
  const priceClaims: O16PriceClaim[] = changed.map((r) => ({ resourceId: r.id, after: r.after, before: r.before }));
  // Jangan pernah menyusun intent yang pasti ditolak reducer/validator O16.
  if (typeof text === "string" && text.length > O16_MAX_TEXT) errors.push(`Teks HSD melebihi batas ${O16_MAX_TEXT} karakter`);
  if (targets.length > O16_MAX_TARGETS) errors.push(`Dokumen HSD menyentuh ${targets.length} target, melebihi batas ${O16_MAX_TARGETS}`);
  if (priceClaims.length > O16_MAX_PRICE_CLAIMS) errors.push(`Dokumen HSD mengubah ${priceClaims.length} harga, melebihi batas ${O16_MAX_PRICE_CLAIMS} klaim`);
  if (!errors.length && !changed.length) errors.push("Dokumen HSD tidak mengubah harga apa pun");
  return {
    ok: errors.length === 0 && changed.length > 0,
    errors,
    ...(errors.length === 0 && changed.length > 0
      ? { command: { type: O16_HSD_COMMAND, payload: { text, options: opts } } }
      : {}),
    targets,
    priceClaims,
    totalBefore: preview.totalBefore,
    totalAfter: preview.totalAfter,
    area: preview.area,
    period: preview.period,
  };
}

export interface O16HsdReduceResult {
  project: Project;
  changed: boolean;
  reason?: string;
}

/**
 * Reducer HSD: menerapkan dokumen ke proyek otoritas terkini.
 * Dokumen tidak sah / tanpa perubahan → proyek asal (changed=false) dengan alasan,
 * tidak pernah sukses palsu.
 */
export function hsdReducer(project: Project, command: O16Command): O16HsdReduceResult {
  if (!command || typeof command !== "object") return { project, changed: false, reason: "Perintah HSD tidak sah" };
  if (command.type !== O16_HSD_COMMAND) return { project, changed: false, reason: `Perintah "${command.type}" bukan perintah HSD` };
  if (!o16IsRecord(command.payload)) return { project, changed: false, reason: "Payload HSD bukan objek" };
  const text = command.payload.text;
  if (typeof text !== "string" || !text.trim()) return { project, changed: false, reason: "Teks HSD kosong" };
  if (text.length > O16_MAX_TEXT) return { project, changed: false, reason: `Teks HSD melebihi batas ${O16_MAX_TEXT} karakter` };
  const rawOpts = command.payload.options;
  const options: O16HsdOptions = {};
  if (rawOpts !== undefined && rawOpts !== null) {
    if (!o16IsRecord(rawOpts)) return { project, changed: false, reason: "Opsi HSD bukan objek" };
    if (rawOpts.at !== undefined) {
      if (typeof rawOpts.at !== "string") return { project, changed: false, reason: "Opsi at HSD bukan teks" };
      options.at = rawOpts.at;
    }
    if (rawOpts.gantiHargaManual !== undefined) {
      if (typeof rawOpts.gantiHargaManual !== "boolean") return { project, changed: false, reason: "Opsi gantiHargaManual HSD bukan boolean" };
      options.gantiHargaManual = rawOpts.gantiHargaManual;
    }
  }
  const next = applyUniversal(project, text, options);
  if (next === project) return { project, changed: false, reason: "Dokumen HSD tidak menghasilkan perubahan (galat atau harga sama)" };
  return { project: next, changed: true };
}

/** Payload perintah HSD kanonik (dipakai tes/A12); teks & opsi harus JSON aman. */
export function hsdCommandPayload(text: string, options?: O16HsdOptions): Record<string, O16Json> {
  const opts = hsdOptionsJson(options);
  return { text, options: opts as unknown as O16Json };
}
