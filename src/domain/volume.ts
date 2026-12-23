// Rumus volume. Setiap baris rincian dihitung dari parameter sumbernya — tidak ada angka turunan dari total akhir.
//
// SATU SUMBER BENTUK RUMUS: peta VOL_KINDS di bawah adalah satu-satunya definisi
// bentuk rumus per jenis rincian. Mesin hitung ketat P3 (`domain/volumeP3.ts`)
// memakai `fn` yang sama setelah memvalidasi dimensi & mengonversi satuan ke meter,
// sehingga tidak ada rumus baris yang disalin di tempat lain.
//
// Catatan kompatibilitas: `volRowValue` di bawah adalah jalur tampilan LAMA yang
// LENIENT (dimensi hilang dianggap 0) demi data lama dan pemanggil O/R17.
// `volSum` (total) memakai pemeriksaan ketat: kosong ≠ nol, nol eksplisit sah,
// nilai tidak sah menghasilkan NaN agar tidak diterbitkan sebagai total.
// Hitungan baru yang menolak dimensi kosong/negatif tetap wajib lewat `volumeP3`.
import type { VolKind, VolRow } from "./types";

export type VolField = "p" | "l" | "l2" | "t" | "k";
/** Semua medan dimensi yang mungkin dipakai satu baris rincian (urutan tampilan). */
export const VOL_FIELDS: readonly VolField[] = ["p", "l", "l2", "t", "k"];
const v = (x?: number) => (typeof x === "number" && isFinite(x) ? x : 0);

/**
 * Konversi satu dimensi ke METER (mm ÷ 1000, cm ÷ 100, m apa adanya; kosong =
 * meter untuk data lama). Cermin `volumeP3.convertDimension`: modul P3 mengimpor
 * berkas ini, jadi konversi tidak boleh diimpor balik dari sana (siklus impor).
 * `k` adalah faktor/rasio (mis. kg/m³), bukan panjang: tidak pernah dikonversi.
 */
const dimensionToMeter = (value: number, unit: VolRow["unit"]): number =>
  unit === "mm" ? value / 1000 : unit === "cm" ? value / 100 : value;

export const VOL_KINDS: Record<VolKind, { label: string; expr: string; f: VolField[]; fn: (r: VolRow) => number }> = {
  n: { label: "Jumlah (unit / titik / ls)", expr: "n", f: [], fn: (r) => v(r.n) },
  p: { label: "Panjang", expr: "n × P", f: ["p"], fn: (r) => v(r.n) * v(r.p) },
  pl: { label: "Luas (P × L)", expr: "n × P × L", f: ["p", "l"], fn: (r) => v(r.n) * v(r.p) * v(r.l) },
  plt: { label: "Volume (P × L × T)", expr: "n × P × L × T", f: ["p", "l", "t"], fn: (r) => v(r.n) * v(r.p) * v(r.l) * v(r.t) },
  trap: {
    label: "Galian trapesium",
    expr: "n × P × ((L1 + L2) / 2) × T",
    f: ["p", "l", "l2", "t"],
    fn: (r) => v(r.n) * v(r.p) * ((v(r.l) + v(r.l2)) / 2) * v(r.t),
  },
  keliling: { label: "Selimut keliling (bekisting kolom/footplat)", expr: "n × 2 × (L + T) × P", f: ["p", "l", "t"], fn: (r) => v(r.n) * 2 * (v(r.l) + v(r.t)) * v(r.p) },
  sisi2: { label: "Dua sisi (bekisting sloof)", expr: "n × 2 × T × P", f: ["p", "t"], fn: (r) => v(r.n) * 2 * v(r.t) * v(r.p) },
  balok3: { label: "Tiga sisi (bekisting balok)", expr: "n × (L + 2 × T) × P", f: ["p", "l", "t"], fn: (r) => v(r.n) * (v(r.l) + 2 * v(r.t)) * v(r.p) },
  faktor: { label: "Volume × faktor (mis. rasio besi kg/m³)", expr: "n × P × L × T × k", f: ["p", "l", "t", "k"], fn: (r) => v(r.n) * v(r.p) * v(r.l) * v(r.t) * v(r.k) },
};

/** Satuan hasil geometris per jenis (dimensi sudah dalam meter). n/faktor memakai satuan item. */
export const VOL_KIND_UNITS: Record<VolKind, string> = {
  n: "unit",
  p: "m",
  pl: "m²",
  plt: "m³",
  trap: "m³",
  keliling: "m²",
  sisi2: "m²",
  balok3: "m²",
  faktor: "m³",
};

export const FIELD_LABEL: Record<VolField, string> = { p: "P", l: "L", l2: "L2", t: "T", k: "k" };
/** Tampilan lama (lenient): dimensi hilang = 0. Jangan dipakai untuk validasi/hitungan final. */
export const volRowValue = (r: VolRow) => VOL_KINDS[r.kind].fn(r);
/**
 * Jumlah untuk total: memakai pemeriksaan ketat di bawah. Satu baris kosong/
 * tidak sah menghasilkan NaN (tidak ada total sebagian), sedangkan nol eksplisit
 * tetap dijumlah. `volRowValue` tetap lenient hanya untuk tampilan per baris.
 */
export const volSum = (rows: VolRow[]) => volSumChecked(rows).value;

// ---------- pemeriksaan ketat: kosong ≠ nol ≠ tidak sah ----------

/**
 * Keadaan satu medan dimensi:
 * - "empty"  : tidak diisi (undefined/null) — BUKAN nol;
 * - "invalid": hadir tetapi bukan angka berhingga atau negatif;
 * - "ok"     : angka sah, TERMASUK nol eksplisit (0 adalah nilai yang dipilih).
 */
export type VolFieldState = "ok" | "empty" | "invalid";

export function volFieldState(r: VolRow | undefined, f: VolField): VolFieldState {
  const raw = r?.[f];
  if (raw === undefined || raw === null) return "empty";
  if (typeof raw !== "number" || !isFinite(raw) || raw < 0) return "invalid";
  return "ok";
}

export interface VolCheckIssue {
  field?: VolField | "n";
  code: "VOL-KIND" | "VOL-UNIT" | "VOL-FIELD-EMPTY" | "VOL-FIELD-INVALID";
  msg: string;
}

export interface VolRowCheck {
  rowId: string;
  kind: VolKind | null;
  /** Nilai rumus, atau null bila kosong/tidak sah (tidak pernah diganti 0 diam-diam). */
  value: number | null;
  /** Dimensi SETELAH konversi ke meter (k = faktor/rasio, tidak dikonversi), sama seperti P3. */
  fields: Partial<Record<VolField, number>>;
  issues: VolCheckIssue[];
}

/**
 * Periksa satu rincian lama dengan aturan yang sama seperti mesin ketat P3:
 * dimensi wajib kosong = masalah (bukan 0), nol eksplisit sah, nilai tidak sah
 * (teks/negatif/non-hingga) dibedakan dari kosong, dan dimensi dikonversi ke
 * meter menurut `unit` sebelum rumus VOL_KINDS dijalankan (k tidak dikonversi).
 * Baris dengan masalah tidak punya `value`; pemanggil wajib memblokir total,
 * bukan memakai 0.
 */
export function volRowCheck(r: VolRow): VolRowCheck {
  const rowId = r && typeof r.id === "string" ? r.id : "";
  const issues: VolCheckIssue[] = [];
  const fields: Partial<Record<VolField, number>> = {};
  const kind: VolKind | null = r && Object.prototype.hasOwnProperty.call(VOL_KINDS, r.kind) ? r.kind : null;
  if (!kind) issues.push({ code: "VOL-KIND", msg: `jenis rincian "${String(r?.kind)}" tidak dikenal` });
  if (!r || typeof r.n !== "number" || !isFinite(r.n)) issues.push({ field: "n", code: "VOL-FIELD-INVALID", msg: `nilai n bukan angka berhingga (${String(r?.n)})` });
  if (r && r.unit !== undefined && r.unit !== null && r.unit !== "mm" && r.unit !== "cm" && r.unit !== "m") {
    issues.push({ code: "VOL-UNIT", msg: `satuan dimensi "${String(r.unit)}" tidak dikenal (mm/cm/m)` });
  }
  const required = kind ? VOL_KINDS[kind].f : [];
  for (const f of VOL_FIELDS) {
    const state = volFieldState(r, f);
    if (state === "empty") {
      // Kosong hanya bermasalah bila jenis memang membutuhkannya; 0 eksplisit tidak.
      if (required.includes(f)) issues.push({ field: f, code: "VOL-FIELD-EMPTY", msg: `dimensi ${FIELD_LABEL[f]} wajib diisi untuk jenis "${String(r?.kind)}" (kosong ≠ 0; tulis 0 bila memang nol)` });
      continue;
    }
    if (state === "invalid") {
      issues.push({ field: f, code: "VOL-FIELD-INVALID", msg: `dimensi ${FIELD_LABEL[f]} tidak sah (${String(r?.[f])})` });
      continue;
    }
    const raw = r?.[f];
    // Simpan dimensi dalam meter agar `fields` sama artinya dengan P3; k tetap.
    if (typeof raw === "number") fields[f] = f === "k" ? raw : dimensionToMeter(raw, r?.unit);
  }
  if (!kind || issues.length) return { rowId, kind, value: null, fields, issues };
  const value = VOL_KINDS[kind].fn({ ...r, ...fields });
  if (typeof value !== "number" || !isFinite(value)) {
    issues.push({ code: "VOL-FIELD-INVALID", msg: `hasil hitung bukan angka berhingga (${String(value)})` });
    return { rowId, kind, value: null, fields, issues };
  }
  return { rowId, kind, value, fields, issues };
}

/** Masalah satu rincian (kosong/tidak sah dibedakan); [] untuk baris sah. */
export const volRowIssues = (r: VolRow): VolCheckIssue[] => volRowCheck(r).issues;
/** Nilai ketat satu rincian: angka (termasuk 0 eksplisit) atau null bila kosong/tidak sah. */
export const volRowValueStrict = (r: VolRow): number | null => volRowCheck(r).value;

/**
 * Jumlah ketat rincian lama: satu baris kosong/tidak sah membuat hasil NaN
 * (tidak ada total sebagian yang tampak sah). Nol eksplisit tetap ikut dijumlah.
 */
export function volSumChecked(rows: VolRow[]): { value: number; issues: { rowId: string; issue: VolCheckIssue }[] } {
  let sum = 0;
  let bad = false;
  const issues: { rowId: string; issue: VolCheckIssue }[] = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    const c = volRowCheck(r);
    for (const issue of c.issues) issues.push({ rowId: c.rowId, issue });
    if (c.value === null) bad = true;
    else sum += c.value;
  }
  return { value: bad ? Number.NaN : sum, issues };
}
