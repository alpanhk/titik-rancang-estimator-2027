// P3 (A3) — MESIN RUMUS AMAN & HITUNG VOLUME.
// Kontrak: P/agen/1/api.md §7.2 (dan P/agen/P3/api.md untuk rincian keputusan).
//
// Prinsip:
// - MURNI: tanpa React/store, tidak mengubah masukan, tanpa efek samping.
// - TANPA EKSEKUSI KODE: tidak ada eval/Function/import dinamis; rumus hanya data
//   yang dibaca tokenizer + parser turun-tangan di berkas ini. Teks sel tidak pernah
//   dijalankan sebagai kode, bahkan bila berbentuk "=..." atau "Function(...)".
// - TANPA AKSES BERKAS/JARINGAN: semua nilai berasal dari FormulaContext pemanggil.
// - KOSONG ≠ NOL: sel/parameter yang tidak ada adalah galat, bukan 0 diam-diam.
// - SATU SUMBER HITUNG: bentuk rumus per jenis rincian tetap di `domain/volume.ts`
//   (VOL_KINDS); modul ini hanya menambah konversi satuan, validasi ketat dan mesin
//   ekspresi. Tidak ada rumus baris yang disalin di sini.
//
// Batas angka/ekspresi ada di FORMULA_* dan VOLUME_MAX_EXPR_LEN (P1) agar
// masukan pengguna tidak dapat membuat proses kehabisan memori/waktu.
import type { VolKind, VolRow, VolumeCell, VolumeColumn, VolumeUnit } from "./types";
import { VOLUME_ISSUE_CODES, VOLUME_MAX_EXPR_LEN, type VolumeIssue } from "./volumeP1";
import { FIELD_LABEL, VOL_KINDS, VOL_KIND_UNITS, VOL_FIELDS, type VolField } from "./volume";

// ---------- konversi & dimensi ----------

/**
 * Konversi satu dimensi ke METER. mm ÷ 1000, cm ÷ 100, m apa adanya.
 * Melempar galat untuk nilai non-hingga atau satuan tak dikenal (pemanggil
 * `rowVolume` memvalidasi lebih dulu dan melaporkannya sebagai VolumeIssue).
 */
export function convertDimension(value: number, from: VolumeUnit): number {
  if (typeof value !== "number" || !isFinite(value)) throw new RangeError("nilai dimensi bukan angka berhingga");
  switch (from) {
    case "mm":
      return value / 1000;
    case "cm":
      return value / 100;
    case "m":
      return value;
    default:
      throw new RangeError(`satuan dimensi "${String(from)}" tidak dikenal (mm/cm/m)`);
  }
}

/** Medan dimensi yang WAJIB untuk satu jenis rincian (salinan, bukan array internal). */
export function requiredFields(kind: VolKind): VolField[] {
  if (!Object.prototype.hasOwnProperty.call(VOL_KINDS, kind)) return [];
  return [...VOL_KINDS[kind].f];
}

// ---------- hitung baris rincian ----------

export interface VolumeRowResult {
  rowId: string;
  kind: VolKind;
  /** Satuan hasil hitung (m, m², m³ atau satuan item untuk jenis n/faktor). */
  unit: string;
  /** Nilai presisi penuh; 0 bila baris tidak sah (baris itu TIDAK ikut total). */
  value: number;
  /** Dimensi SETELAH konversi ke meter (k = faktor/rasio, tidak dikonversi). */
  fields: Partial<Record<VolField, number>>;
  issues: VolumeIssue[];
}

export interface VolumeResult {
  rows: VolumeRowResult[];
  /** Jumlah nilai positif baris sah. */
  gross: number;
  /** |jumlah nilai negatif baris sah|. */
  deductions: number;
  /** gross − deductions. */
  net: number;
  issues: VolumeIssue[];
}

/** Satuan ukur yang dikenali untuk validasi satuan item (m, m², m³). */
const MEASURE_UNITS = ["m", "m2", "m3"];

/** Normalisasi satuan tampilan: "M²" → "m2", "m³" → "m3", "M" → "m". */
function normUnit(u: string | undefined): string {
  return (u ?? "")
    .trim()
    .toLowerCase()
    .replace(/²/g, "2")
    .replace(/³/g, "3")
    .replace(/^m\^2$/, "m2")
    .replace(/^m\^3$/, "m3");
}

/** Unit hasil geometris satu jenis; n/faktor mengikuti satuan item. */
function resultUnitOf(kind: VolKind, itemUnit?: string): string {
  const own = VOL_KIND_UNITS[kind];
  if (kind === "n" || kind === "faktor") {
    const iu = (itemUnit ?? "").trim();
    return iu || own;
  }
  return own;
}

/**
 * Hitung SATU baris rincian secara ketat:
 * 1. konversi dimensi ke meter SEBELUM perkalian/pangkat (lewat `convertDimension`);
 * 2. dimensi wajib yang kosong = galat, bukan 0; nol eksplisit sah;
 *    n boleh negatif, p/l/l2/t/k negatif ditolak;
 * 3. non-hingga & satuan tak dikenal ditolak;
 * 4. rumus per jenis tetap di VOL_KINDS (`domain/volume.ts`) — tidak disalin.
 * Baris ber-galat menghasilkan value 0 dan issue error; `computeVolumeRows`
 * mengeluarkannya dari total.
 */
export function rowVolume(row: VolRow, opts?: { itemUnit?: string }): VolumeRowResult {
  const issues: VolumeIssue[] = [];
  const rowId = row && typeof row.id === "string" ? row.id : "";
  const push = (sev: VolumeIssue["sev"], code: string, msg: string) =>
    issues.push({ code, sev, msg, ...(rowId ? { rowId } : {}) });
  const rawKind = row ? row.kind : undefined;
  if (!rawKind || !Object.prototype.hasOwnProperty.call(VOL_KINDS, rawKind)) {
    push("error", VOLUME_ISSUE_CODES.ROW_KIND, `jenis rincian "${String(rawKind)}" tidak dikenal`);
    return { rowId, kind: "n", unit: "", value: 0, fields: {}, issues };
  }
  const kind = rawKind as VolKind;
  const unitOut = resultUnitOf(kind, opts?.itemUnit);

  // n: wajib angka berhingga; boleh negatif (baris pengurang).
  if (typeof row.n !== "number" || !isFinite(row.n)) {
    push("error", VOLUME_ISSUE_CODES.ROW_VALUE, `nilai n bukan angka berhingga (${String(row.n)})`);
  }

  // Satuan dimensi baris: kosong = meter (data lama).
  let unit: VolumeUnit = "m";
  if (row.unit !== undefined && row.unit !== null) {
    if (row.unit === "mm" || row.unit === "cm" || row.unit === "m") unit = row.unit;
    else push("error", VOLUME_ISSUE_CODES.UNIT, `satuan dimensi "${String(row.unit)}" tidak dikenal (mm/cm/m)`);
  }

  // Dimensi: validasi semua yang hadir, wajibkan yang diperlukan jenis.
  const required = requiredFields(kind);
  const fields: Partial<Record<VolField, number>> = {};
  for (const f of VOL_FIELDS) {
    const raw = row[f];
    if (raw === undefined || raw === null) {
      if (required.includes(f)) {
        push("error", VOLUME_ISSUE_CODES.ROW_VALUE, `dimensi ${FIELD_LABEL[f]} wajib diisi untuk jenis "${kind}" (kosong ≠ 0)`);
      }
      continue;
    }
    if (typeof raw !== "number" || !isFinite(raw)) {
      push("error", VOLUME_ISSUE_CODES.ROW_VALUE, `dimensi ${FIELD_LABEL[f]} bukan angka berhingga (${String(raw)})`);
      continue;
    }
    if (raw < 0) {
      push("error", VOLUME_ISSUE_CODES.ROW_VALUE, `dimensi ${FIELD_LABEL[f]} negatif (${raw})`);
      continue;
    }
    // k adalah faktor/rasio (mis. kg/m³), BUKAN panjang: tidak dikonversi.
    fields[f] = f === "k" ? raw : convertDimension(raw, unit);
  }

  // Satuan item: hanya peringatan untuk hasil geometris yang jelas berbeda.
  const itemUnit = (opts?.itemUnit ?? "").trim();
  if (itemUnit && kind !== "n" && kind !== "faktor") {
    const iu = normUnit(itemUnit);
    const own = normUnit(VOL_KIND_UNITS[kind]);
    if (MEASURE_UNITS.includes(iu) && MEASURE_UNITS.includes(own) && iu !== own) {
      push("warn", VOLUME_ISSUE_CODES.UNIT, `satuan item "${itemUnit}" berbeda dengan satuan hasil ${VOL_KIND_UNITS[kind]} untuk jenis "${kind}"`);
    }
  }

  if (issues.some((i) => i.sev === "error")) {
    return { rowId, kind, unit: unitOut, value: 0, fields, issues };
  }

  // Rumus baris SATU sumber: VOL_KINDS (domain/volume.ts).
  const converted: VolRow = { ...row, ...fields };
  let value = VOL_KINDS[kind].fn(converted);
  if (typeof value !== "number" || !isFinite(value)) {
    push("error", VOLUME_ISSUE_CODES.ROW_VALUE, `hasil hitung bukan angka berhingga (${String(value)})`);
    value = 0;
  }
  return { rowId, kind, unit: unitOut, value, fields, issues };
}

/**
 * Hitung banyak baris rincian sekaligus. Baris ber-issue error TIDAK pernah ikut
 * total (bukan dianggap 0): gross = jumlah nilai positif, deductions = |jumlah
 * nilai negatif|, net = gross − deductions.
 */
export function computeVolumeRows(rows: VolRow[], opts?: { itemUnit?: string }): VolumeResult {
  const list: VolRow[] = Array.isArray(rows) ? rows : [];
  const out: VolumeRowResult[] = [];
  let gross = 0;
  let deductions = 0;
  for (const row of list) {
    let r: VolumeRowResult;
    try {
      r = rowVolume(row, opts);
    } catch (e) {
      // Pertahanan terakhir: masukan rusak tidak boleh menjatuhkan pemanggil.
      r = {
        rowId: row && typeof row.id === "string" ? row.id : "",
        kind: "n",
        unit: "",
        value: 0,
        fields: {},
        issues: [
          {
            code: VOLUME_ISSUE_CODES.ROW_VALUE,
            sev: "error",
            msg: e instanceof Error ? e.message : String(e),
            ...(row && typeof row.id === "string" && row.id ? { rowId: row.id } : {}),
          },
        ],
      };
    }
    out.push(r);
    if (r.issues.some((i) => i.sev === "error")) continue;
    if (r.value > 0) gross += r.value;
    else if (r.value < 0) deductions += -r.value;
  }
  return {
    rows: out,
    gross,
    deductions,
    net: gross - deductions,
    issues: out.flatMap((r) => r.issues),
  };
}

// =====================================================================================
// MESIN RUMUS AMAN
// =====================================================================================

export interface FormulaContext {
  /** Nilai sel: "B2" → angka/teks. Kosong ≠ 0. */
  cells?: ReadonlyMap<string, number | string>;
  /** Parameter bernama (kolom, dimensi, konstanta). */
  params?: Readonly<Record<string, number>>;
  /** Konteks lain: sheet (lintas sheet) dan tabel terstruktur. */
  sheets?: Readonly<Record<string, FormulaContext>>;
  /** Huruf kolom A1 yang kolomnya sudah dihapus permanen; rujukan ke sana = galat eksplisit. */
  deletedColumns?: ReadonlySet<string>;
  /** true = koma desimal (default otomatis); false = titik desimal. */
  decimalComma?: boolean;
}

export type FormulaEvaluation = { ok: true; value: number } | { ok: false; error: string };

/** Batas keras mesin rumus (masukan pengguna tidak boleh menghabiskan proses). */
export const FORMULA_MAX_DEPTH = 128;
export const FORMULA_MAX_RANGE_CELLS = 100_000;
export const FORMULA_MAX_ARGS = 255;
export const FORMULA_MAX_TOKENS = 4096;

const FUNCTION_NAMES = ["SUM", "AVERAGE", "MIN", "MAX", "COUNT", "ROUND", "ROUNDUP", "ROUNDDOWN", "ABS", "SQRT", "POWER", "IF", "AND", "OR", "PI"] as const;

class FormulaError extends Error {}

type NumMode = "auto" | "comma" | "dot";
const modeOf = (ctx: FormulaContext): NumMode => (ctx.decimalComma === true ? "comma" : ctx.decimalComma === false ? "dot" : "auto");

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Ambil properti milik sendiri; cocok persis dulu, lalu tanpa beda huruf besar/kecil. */
function findOwn<T>(obj: Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  if (!isRecord(obj)) return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, key)) return obj[key] as T;
  const lower = key.toLowerCase();
  for (const k of Object.keys(obj)) if (k.toLowerCase() === lower) return obj[k] as T;
  return undefined;
}

// ---------- angka: desimal koma/titik + penolakan ambiguitas ----------

export interface ParsedNumber {
  ok: boolean;
  value?: number;
  error?: string;
}

const validGrouping = (s: string, sep: string): boolean => {
  if (!s) return false;
  const parts = s.split(sep);
  return parts[0].length >= 1 && parts[0].length <= 3 && /^\d+$/.test(parts[0]) && parts.slice(1).every((x) => /^\d{3}$/.test(x));
};

/**
 * Baca satu token angka. Mode otomatis MENOLAK bentuk ambigu (mis. "1,234" bisa
 * 1,234 atau 1234) dengan pratinjau kedua arti; mode eksplisit (comma/dot)
 * menetapkan artinya. Tidak pernah mengembalikan NaN/Infinity diam-diam.
 */
function parseNumberToken(tok: string, mode: NumMode): ParsedNumber {
  if (!/^[0-9][0-9.,]*$/.test(tok) || /[.,]$/.test(tok)) return { ok: false, error: `angka "${tok}" tidak lengkap` };
  const dots = tok.split(".").length - 1;
  const commas = tok.split(",").length - 1;
  const finish = (s: string): ParsedNumber => {
    const n = Number(s);
    return isFinite(n) ? { ok: true, value: n } : { ok: false, error: `angka "${tok}" di luar batas` };
  };
  if (dots && commas) {
    // Dua pemisah: yang terakhir = desimal, yang lain = ribuan (harus berkelompok 3).
    const decSep = tok.lastIndexOf(".") > tok.lastIndexOf(",") ? "." : ",";
    const grpSep = decSep === "." ? "," : ".";
    const at = tok.lastIndexOf(decSep);
    const intPart = tok.slice(0, at);
    const decPart = tok.slice(at + 1);
    if (!validGrouping(intPart, grpSep) || !/^\d+$/.test(decPart)) {
      return { ok: false, error: `angka "${tok}" tidak sah: kelompok ribuan harus 3 digit dan desimal di belakang` };
    }
    return finish(`${intPart.split(grpSep).join("")}.${decPart}`);
  }
  if (commas) {
    if (commas > 1) {
      if (!validGrouping(tok, ",")) return { ok: false, error: `angka "${tok}" tidak sah: kelompok ribuan harus 3 digit` };
      return finish(tok.split(",").join(""));
    }
    const [ip, dp] = tok.split(",");
    if (mode === "dot") {
      if (!validGrouping(tok, ",")) return { ok: false, error: `angka "${tok}": koma tidak sah pada mode titik desimal` };
      return finish(tok.split(",").join(""));
    }
    if (mode === "auto" && dp.length === 3 && ip.length <= 3 && ip !== "0") {
      const a = `${ip},${dp}`;
      const b = `${ip}${dp}`;
      return { ok: false, error: `angka "${tok}" ambigu: ${a} (desimal) atau ${b} (ribuan). Tulis salah satu dengan jelas.` };
    }
    return finish(`${ip}.${dp}`);
  }
  if (dots) {
    if (dots > 1) {
      if (!validGrouping(tok, ".")) return { ok: false, error: `angka "${tok}" tidak sah: kelompok ribuan harus 3 digit` };
      return finish(tok.split(".").join(""));
    }
    const [ip, dp] = tok.split(".");
    if (mode === "comma") {
      if (!validGrouping(tok, ".")) return { ok: false, error: `angka "${tok}": titik tidak sah pada mode koma desimal; tulis "${ip},${dp}"` };
      return finish(tok.split(".").join(""));
    }
    if (mode === "auto" && dp.length === 3 && ip.length <= 3 && ip !== "0") {
      const a = `${ip},${dp}`;
      const b = `${ip}${dp}`;
      return { ok: false, error: `angka "${tok}" ambigu: ${a} (desimal) atau ${b} (ribuan). Tulis salah satu dengan jelas.` };
    }
    return finish(tok);
  }
  return finish(tok);
}

/** Baca angka/teks angka dari UI. `decimalComma` kosong = mode otomatis (tolak ambiguitas). */
export function parseNumberText(text: string, decimalComma?: boolean): ParsedNumber {
  const s = typeof text === "string" ? text.trim() : "";
  if (!s) return { ok: false, error: "angka kosong" };
  return parseNumberToken(s, decimalComma === true ? "comma" : decimalComma === false ? "dot" : "auto");
}

// ---------- token ----------

type TokType = "num" | "id" | "qid" | "ref" | "op" | "lp" | "rp" | "lb" | "rb" | "semi" | "comma" | "colon" | "bang";

interface CellRef {
  /** Nama sheet bila ditulis "Sheet!B2"; kosong = konteks sekarang. */
  sheet?: string;
  col: number;
  row: number;
  /** Kunci ternormalisasi: "B2" (huruf kolom besar, tanpa $). */
  key: string;
}

interface Token {
  t: TokType;
  pos: number;
  text: string;
  num?: number;
  ref?: CellRef;
}

const OP_CHARS = new Set(["+", "-", "*", "/", "^", "%", "=", "<", ">"]);

function colToIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function indexToCol(index: number): string {
  let s = "";
  let n = index;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

class Lexer {
  private pos = 0;
  private readonly tokens: Token[] = [];

  constructor(
    private readonly src: string,
    private readonly knownLower: ReadonlySet<string>,
    private readonly mode: NumMode,
  ) {}

  tokenize(): Token[] {
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos];
      if (/\s/.test(ch)) {
        this.pos++;
        continue;
      }
      const start = this.pos;
      if (/[0-9]/.test(ch) || ((ch === "." || ch === ",") && /[0-9]/.test(this.src[this.pos + 1] ?? ""))) {
        this.readNumber();
        continue;
      }
      if (ch === "'") {
        this.readQuoted();
        continue;
      }
      if (/[A-Za-z_$]/.test(ch)) {
        this.readWordOrRef();
        continue;
      }
      switch (ch) {
        case "(":
          this.tokens.push({ t: "lp", pos: start, text: ch });
          this.pos++;
          continue;
        case ")":
          this.tokens.push({ t: "rp", pos: start, text: ch });
          this.pos++;
          continue;
        case "[":
          this.tokens.push({ t: "lb", pos: start, text: ch });
          this.pos++;
          continue;
        case "]":
          this.tokens.push({ t: "rb", pos: start, text: ch });
          this.pos++;
          continue;
        case ";":
          this.tokens.push({ t: "semi", pos: start, text: ch });
          this.pos++;
          continue;
        case ",":
          this.tokens.push({ t: "comma", pos: start, text: ch });
          this.pos++;
          continue;
        case ":":
          this.tokens.push({ t: "colon", pos: start, text: ch });
          this.pos++;
          continue;
        case "!":
          this.tokens.push({ t: "bang", pos: start, text: ch });
          this.pos++;
          continue;
        case "×":
          this.tokens.push({ t: "op", pos: start, text: "*" });
          this.pos++;
          continue;
        case "÷":
          this.tokens.push({ t: "op", pos: start, text: "/" });
          this.pos++;
          continue;
        case "−":
          this.tokens.push({ t: "op", pos: start, text: "-" });
          this.pos++;
          continue;
        default:
      }
      if (OP_CHARS.has(ch)) {
        let op = ch;
        this.pos++;
        const next = this.src[this.pos];
        if ((ch === "<" && (next === ">" || next === "=")) || (ch === ">" && next === "=")) {
          op += next;
          this.pos++;
        }
        this.tokens.push({ t: "op", pos: start, text: op });
        continue;
      }
      throw new FormulaError(`karakter tak dikenal "${ch}" (posisi ${start + 1})`);
    }
    if (this.tokens.length > FORMULA_MAX_TOKENS) throw new FormulaError(`rumus melebihi ${FORMULA_MAX_TOKENS} token`);
    return this.tokens;
  }

  private readNumber(): void {
    const start = this.pos;
    let end = start;
    while (end < this.src.length && /[0-9]/.test(this.src[end])) end++;
    for (;;) {
      const ch = this.src[end];
      if (ch !== "." && ch !== ",") break;
      // Mode titik desimal: koma adalah pemisah argumen, bukan bagian angka.
      if (ch === "," && this.mode === "dot") break;
      if (!/[0-9]/.test(this.src[end + 1] ?? "")) break;
      end++;
      while (end < this.src.length && /[0-9]/.test(this.src[end])) end++;
    }
    const text = this.src.slice(start, end);
    const parsed = parseNumberToken(text, this.mode);
    if (!parsed.ok) throw new FormulaError(parsed.error ?? `angka "${text}" tidak sah`);
    this.tokens.push({ t: "num", pos: start, text, num: parsed.value });
    this.pos = end;
  }

  private readQuoted(): void {
    const start = this.pos;
    this.pos++; // '
    let out = "";
    for (;;) {
      if (this.pos >= this.src.length) throw new FormulaError(`nama sheet kutipan tidak ditutup (posisi ${start + 1})`);
      const ch = this.src[this.pos];
      if (ch === "'") {
        if (this.src[this.pos + 1] === "'") {
          out += "'";
          this.pos += 2;
          continue;
        }
        this.pos++;
        break;
      }
      out += ch;
      this.pos++;
    }
    this.tokens.push({ t: "qid", pos: start, text: out });
  }

  /** Referensi sel di posisi sekarang (boundary ketat), atau null. */
  private tryCellRef(): { col: number; row: number; key: string; text: string; absCol: boolean; absRow: boolean } | null {
    const rest = this.src.slice(this.pos);
    const m = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![A-Za-z0-9_])/.exec(rest);
    if (!m) return null;
    const col = colToIndex(m[2]);
    const row = Number(m[4]);
    if (!row) return null;
    return { col, row, key: `${m[2].toUpperCase()}${row}`, text: m[0], absCol: m[1] === "$", absRow: m[3] === "$" };
  }

  private readWordOrRef(): void {
    const start = this.pos;
    const ref = this.tryCellRef();
    // "B2!" selalu nama sheet, bukan sel B2.
    const followedByBang = ref ? this.src[this.pos + ref.text.length] === "!" : false;
    if (ref && !followedByBang) {
      // Nama parameter yang berbentuk sel (mis. L2) menang, kecuali absolut $L$2.
      const forced = ref.absCol && ref.absRow;
      if (forced || !this.knownLower.has(ref.text.toLowerCase())) {
        this.pos += ref.text.length;
        this.tokens.push({ t: "ref", pos: start, text: ref.text, ref: { col: ref.col, row: ref.row, key: ref.key } });
        return;
      }
    }
    // Kandidat kata: huruf/angka/_ dan tanda hubung di antara bagian kata.
    let end = start;
    while (end < this.src.length && /[A-Za-z0-9_]/.test(this.src[end])) end++;
    for (;;) {
      if (this.src[end] !== "-") break;
      let j = end + 1;
      if (!/[A-Za-z0-9_]/.test(this.src[j] ?? "")) break;
      while (j < this.src.length && /[A-Za-z0-9_]/.test(this.src[j])) j++;
      end = j;
    }
    const candidate = this.src.slice(start, end);
    // Nama dikenal terpanjang menang (mis. "VC-P" utuh, "A-B" tetap A − B bila tak dikenal).
    // Potongan hanya sah pada batas kata: "VC" boleh dari "VC-P", "PI" bukan dari "Pintu".
    for (let len = candidate.length; len > 0; len--) {
      const after = candidate[len];
      if (after !== undefined && /[A-Za-z0-9_]/.test(after)) continue;
      const s = candidate.slice(0, len);
      if (this.knownLower.has(s.toLowerCase())) {
        this.pos = start + len;
        this.tokens.push({ t: "id", pos: start, text: s });
        return;
      }
    }
    if (!/[A-Za-z_]/.test(this.src[start] ?? "")) throw new FormulaError(`karakter tak dikenal "${this.src[start]}" (posisi ${start + 1})`);
    let stdEnd = start;
    while (stdEnd < this.src.length && /[A-Za-z0-9_]/.test(this.src[stdEnd])) stdEnd++;
    this.pos = stdEnd;
    this.tokens.push({ t: "id", pos: start, text: this.src.slice(start, stdEnd) });
  }
}

// ---------- AST ----------

type Node =
  | { k: "num"; v: number }
  | { k: "cell"; ref: CellRef }
  | { k: "range"; a: CellRef; b: CellRef }
  | { k: "name"; v: string }
  | { k: "struct"; table: string; col: string }
  | { k: "call"; name: string; args: Node[] }
  | { k: "unary"; op: "+" | "-"; a: Node }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "pct"; a: Node };

function tokText(t: Token): string {
  return t.text;
}

class Parser {
  private i = 0;
  private depth = 0;

  constructor(private readonly toks: Token[]) {}

  parse(): Node {
    const n = this.expr();
    if (this.i < this.toks.length) throw new FormulaError(`token tak terduga "${tokText(this.toks[this.i])}" (posisi ${this.toks[this.i].pos + 1})`);
    return n;
  }

  private peek(): Token | undefined {
    return this.toks[this.i];
  }

  private next(): Token {
    const t = this.toks[this.i];
    if (!t) throw new FormulaError("ekspresi berakhir terlalu cepat");
    this.i++;
    return t;
  }

  private enter(): void {
    if (++this.depth > FORMULA_MAX_DEPTH) throw new FormulaError(`ekspresi terlalu bertingkat (batas ${FORMULA_MAX_DEPTH})`);
  }

  private leave(): void {
    this.depth--;
  }

  private expr(): Node {
    return this.comparison();
  }

  private comparison(): Node {
    let a = this.additive();
    for (;;) {
      const t = this.peek();
      if (!t || t.t !== "op" || !["=", "<>", "<", ">", "<=", ">="].includes(t.text)) return a;
      this.i++;
      a = { k: "bin", op: t.text, a, b: this.additive() };
    }
  }

  private additive(): Node {
    let a = this.multiplicative();
    for (;;) {
      const t = this.peek();
      if (!t || t.t !== "op" || (t.text !== "+" && t.text !== "-")) return a;
      this.i++;
      a = { k: "bin", op: t.text, a, b: this.multiplicative() };
    }
  }

  private multiplicative(): Node {
    let a = this.unary();
    for (;;) {
      const t = this.peek();
      if (!t || t.t !== "op" || (t.text !== "*" && t.text !== "/")) return a;
      this.i++;
      a = { k: "bin", op: t.text, a, b: this.unary() };
    }
  }

  private unary(): Node {
    const t = this.peek();
    if (t && t.t === "op" && (t.text === "+" || t.text === "-")) {
      this.i++;
      this.enter();
      try {
        return { k: "unary", op: t.text, a: this.unary() };
      } finally {
        this.leave();
      }
    }
    return this.power();
  }

  private power(): Node {
    const base = this.postfix();
    const t = this.peek();
    if (t && t.t === "op" && t.text === "^") {
      this.i++;
      this.enter();
      try {
        return { k: "bin", op: "^", a: base, b: this.unary() };
      } finally {
        this.leave();
      }
    }
    return base;
  }

  private postfix(): Node {
    let a = this.primary();
    for (;;) {
      const t = this.peek();
      if (!t || t.t !== "op" || t.text !== "%") return a;
      this.i++;
      a = { k: "pct", a };
    }
  }

  private primary(): Node {
    const t = this.next();
    if (t.t === "num") return { k: "num", v: t.num as number };
    if (t.t === "ref") {
      const a = t.ref as CellRef;
      const colon = this.peek();
      if (colon && colon.t === "colon") {
        this.i++;
        const b = this.next();
        if (b.t !== "ref") throw new FormulaError(`setelah ":" harus referensi sel (posisi ${b.pos + 1})`);
        return { k: "range", a, b: b.ref as CellRef };
      }
      if (this.peek()?.t === "lb") return this.bracketRef(t.text);
      return { k: "cell", ref: a };
    }
    if (t.t === "id" || t.t === "qid") {
      const bang = this.peek();
      if (bang && bang.t === "bang") {
        this.i++;
        const nref = this.next();
        if (nref.t !== "ref") throw new FormulaError(`setelah "${t.text}!" harus referensi sel (posisi ${nref.pos + 1})`);
        const ref: CellRef = { ...(nref.ref as CellRef), sheet: t.text };
        const colon = this.peek();
        if (colon && colon.t === "colon") {
          this.i++;
          const b = this.next();
          if (b.t !== "ref") throw new FormulaError(`setelah ":" harus referensi sel (posisi ${b.pos + 1})`);
          return { k: "range", a: ref, b: b.ref as CellRef };
        }
        return { k: "cell", ref };
      }
      if (t.t === "qid") throw new FormulaError(`nama sheet '${t.text}' harus diikuti "!"`);
      const lp = this.peek();
      if (lp && lp.t === "lp") {
        this.i++;
        return this.call(t.text);
      }
      const lb = this.peek();
      if (lb && lb.t === "lb") return this.bracketRef(t.text);
      return { k: "name", v: t.text };
    }
    if (t.t === "lb") {
      // [Nama] = nama parameter yang mungkin bertanda hubung/spasi.
      // Spasi memecah nama menjadi beberapa token; satukan kembali sampai "]".
      const parts: string[] = [];
      for (;;) {
        const inner = this.peek();
        if (!inner) throw new FormulaError(`"]" penutup hilang (posisi ${t.pos + 1})`);
        this.i++;
        if (inner.t === "rb") break;
        if (inner.t !== "id" && inner.t !== "qid" && inner.t !== "num") throw new FormulaError(`isi "[...]" harus nama parameter (posisi ${inner.pos + 1})`);
        parts.push(inner.text);
      }
      if (!parts.length) throw new FormulaError(`isi "[...]" kosong (posisi ${t.pos + 1})`);
      return { k: "name", v: parts.join(" ") };
    }
    if (t.t === "lp") {
      this.enter();
      try {
        const e = this.expr();
        const rp = this.peek();
        if (!rp || rp.t !== "rp") throw new FormulaError(`kurung tutup hilang${rp ? ` (posisi ${rp.pos + 1})` : ""}`);
        this.i++;
        return e;
      } finally {
        this.leave();
      }
    }
    throw new FormulaError(`token tak terduga "${tokText(t)}" (posisi ${t.pos + 1})`);
  }

  /** `Nama[Kolom]` — tabel terstruktur. Dipanggil setelah token nama. */
  private bracketRef(table: string): Node {
    this.i++; // [
    const inner = this.next();
    if (inner.t !== "id" && inner.t !== "qid" && inner.t !== "num") throw new FormulaError(`isi "[...]" harus nama kolom (posisi ${inner.pos + 1})`);
    const rb = this.peek();
    if (!rb || rb.t !== "rb") throw new FormulaError(`"]" penutup tabel hilang${rb ? ` (posisi ${rb.pos + 1})` : ""}`);
    this.i++;
    return { k: "struct", table, col: inner.text };
  }

  private call(name: string): Node {    const args: Node[] = [];
    if (this.peek()?.t !== "rp") {
      for (;;) {
        args.push(this.expr());
        const sep = this.peek();
        if (sep && (sep.t === "semi" || sep.t === "comma")) {
          this.i++;
          continue;
        }
        break;
      }
    }
    const rp = this.peek();
    if (!rp || rp.t !== "rp") throw new FormulaError(`argumen "${name}" tidak ditutup ")"${rp ? ` (posisi ${rp.pos + 1})` : ""}`);
    this.i++;
    if (args.length > FORMULA_MAX_ARGS) throw new FormulaError(`fungsi "${name}" melebihi ${FORMULA_MAX_ARGS} argumen`);
    return { k: "call", name, args };
  }
}

// ---------- evaluasi ----------

interface RangeValue {
  k: "range";
  values: number[];
  label: string;
}
type Value = number | RangeValue;

interface EvalEnv {
  mode: NumMode;
  cell(ref: CellRef): number | string | undefined;
  param(name: string): number | undefined;
  structured(table: string, col: string): number | RangeValue;
}

const isRange = (v: Value): v is RangeValue => typeof v === "object";

/** Geser desimal lalu bulatkan dengan `op` pada nilai absolut (tanda dipulihkan). */
function roundShifted(x: number, digits: number, op: (n: number) => number): number {
  if (!isFinite(x) || x === 0) return x;
  const sign = x < 0 ? -1 : 1;
  const abs = Math.abs(x);
  if (abs >= 1e15) return x; // di luar presisi aman; jangan mengarang digit
  const shifted = Number(`${abs}e${digits}`);
  if (!isFinite(shifted)) return x;
  return sign * Number(`${op(shifted)}e${-digits}`);
}

/** Pembulatan setengah menjauhi nol seperti Excel/Rust (bukan Math.round -2,5 = -2). */
function roundHalfAway(x: number, digits: number): number {
  return roundShifted(x, digits, Math.round);
}

/** ROUNDUP: selalu menjauhi nol. */
function roundUpAway(x: number, digits: number): number {
  return roundShifted(x, digits, Math.ceil);
}

/** ROUNDDOWN: selalu menuju nol (pemotongan digit). */
function roundDownToward(x: number, digits: number): number {
  return roundShifted(x, digits, Math.floor);
}

class Evaluator {
  constructor(private readonly env: EvalEnv) {}

  eval(n: Node): Value {
    switch (n.k) {
      case "num":
        return n.v;
      case "name": {
        const p = this.env.param(n.v);
        if (p === undefined) {
          // PI tanpa kurung = konstanta, kecuali ada parameter bernama PI.
          if (n.v.toUpperCase() === "PI") return Math.PI;
          throw new FormulaError(`parameter "${n.v}" tidak dikenal`);
        }
        if (!isFinite(p)) throw new FormulaError(`parameter "${n.v}" bukan angka berhingga`);
        return p;
      }
      case "cell": {
        const raw = this.env.cell(n.ref);
        return this.scalarOf(raw, `sel "${n.ref.key}"`);
      }
      case "range":
        return this.rangeOf(n.a, n.b);
      case "struct":
        return this.env.structured(n.table, n.col);
      case "unary": {
        const a = this.num(n.a, "operator unary");
        return n.op === "-" ? -a : a;
      }
      case "pct":
        return this.num(n.a, "persen") / 100;
      case "bin":
        return this.binary(n);
      case "call":
        return this.call(n);
    }
  }

  private scalarOf(raw: number | string | undefined, label: string): number {
    if (raw === undefined) throw new FormulaError(`${label} kosong (kosong ≠ 0)`);
    if (typeof raw === "number") {
      if (!isFinite(raw)) throw new FormulaError(`${label} bukan angka berhingga`);
      return raw;
    }
    const s = raw.trim();
    if (!s) throw new FormulaError(`${label} kosong (kosong ≠ 0)`);
    const p = parseNumberToken(s, this.env.mode);
    if (!p.ok || p.value === undefined) throw new FormulaError(`${label} bukan angka: "${raw}"`);
    return p.value;
  }

  private scalar(v: Value, where: string): number {
    if (isRange(v)) throw new FormulaError(`rentang tidak dapat dipakai di ${where}`);
    if (!isFinite(v)) throw new FormulaError(`hasil ${where} bukan angka berhingga`);
    return v;
  }

  private num(n: Node, where: string): number {
    return this.scalar(this.eval(n), where);
  }

  private rangeOf(a: CellRef, b: CellRef): RangeValue {
    if (a.sheet && b.sheet && a.sheet !== b.sheet) throw new FormulaError(`rentang lintas sheet tidak didukung ("${a.sheet}" dan "${b.sheet}")`);
    const sheet = a.sheet ?? b.sheet;
    const c1 = Math.min(a.col, b.col);
    const c2 = Math.max(a.col, b.col);
    const r1 = Math.min(a.row, b.row);
    const r2 = Math.max(a.row, b.row);
    const count = (c2 - c1 + 1) * (r2 - r1 + 1);
    if (count > FORMULA_MAX_RANGE_CELLS) {
      throw new FormulaError(`rentang ${a.key}:${b.key} terlalu besar (${count} sel, batas ${FORMULA_MAX_RANGE_CELLS})`);
    }
    const values: number[] = [];
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        const key = `${indexToCol(c)}${r}`;
        const raw = this.env.cell({ col: c, row: r, key, ...(sheet ? { sheet } : {}) });
        if (raw === undefined) continue;
        if (typeof raw === "number") {
          if (isFinite(raw)) values.push(raw);
          continue;
        }
        const s = raw.trim();
        if (!s) continue;
        const p = parseNumberToken(s, this.env.mode);
        // Teks bukan angka diabaikan di dalam rentang (seperti SUM spreadsheet);
        // referensi sel langsung tetap galat.
        if (p.ok && p.value !== undefined) values.push(p.value);
      }
    }
    return { k: "range", values, label: `${a.key}:${b.key}` };
  }

  private binary(n: Extract<Node, { k: "bin" }>): number {
    const a = this.num(n.a, `operasi "${n.op}"`);
    const b = this.num(n.b, `operasi "${n.op}"`);
    let out: number;
    switch (n.op) {
      case "+":
        out = a + b;
        break;
      case "-":
        out = a - b;
        break;
      case "*":
        out = a * b;
        break;
      case "/":
        if (b === 0) throw new FormulaError("pembagian dengan nol");
        out = a / b;
        break;
      case "^":
        out = Math.pow(a, b);
        break;
      case "=":
        return Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b)) ? 1 : 0;
      case "<>":
        return Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b)) ? 0 : 1;
      case "<":
        return a < b ? 1 : 0;
      case ">":
        return a > b ? 1 : 0;
      case "<=":
        return a <= b ? 1 : 0;
      case ">=":
        return a >= b ? 1 : 0;
      default:
        throw new FormulaError(`operator "${n.op}" tidak dikenal`);
    }
    if (!isFinite(out)) throw new FormulaError(`hasil operasi "${n.op}" bukan angka berhingga`);
    return out;
  }

  private call(n: Extract<Node, { k: "call" }>): Value {
    const name = n.name.toUpperCase();
    if (!(FUNCTION_NAMES as readonly string[]).includes(name)) throw new FormulaError(`fungsi "${n.name}" tidak dikenal`);
    if (name === "IF") {
      if (n.args.length < 2 || n.args.length > 3) throw new FormulaError("IF butuh 2–3 argumen");
      // MALAS: hanya cabang terpilih yang dievaluasi.
      const cond = this.num(n.args[0], "kondisi IF");
      if (cond !== 0) return this.eval(n.args[1]);
      return n.args[2] ? this.eval(n.args[2]) : 0;
    }
    const args = n.args.map((a) => this.eval(a));
    const flat = (): number[] => args.flatMap((v) => (isRange(v) ? v.values : [v]));
    switch (name) {
      case "SUM":
        return flat().reduce((s, x) => s + x, 0);
      case "MIN": {
        const xs = flat();
        if (!xs.length) throw new FormulaError("MIN tanpa angka");
        return Math.min(...xs);
      }
      case "MAX": {
        const xs = flat();
        if (!xs.length) throw new FormulaError("MAX tanpa angka");
        return Math.max(...xs);
      }
      case "AVERAGE": {
        const xs = flat();
        if (!xs.length) throw new FormulaError("AVERAGE tanpa angka");
        return xs.reduce((s, x) => s + x, 0) / xs.length;
      }
      case "COUNT":
        // Hanya nilai numerik: teks/kosong di rentang sudah dibuang oleh rangeOf.
        return flat().length;
      case "AND": {
        const xs = flat();
        if (!xs.length) throw new FormulaError("AND butuh minimal 1 argumen");
        return xs.every((x) => x !== 0) ? 1 : 0;
      }
      case "OR": {
        const xs = flat();
        if (!xs.length) throw new FormulaError("OR butuh minimal 1 argumen");
        return xs.some((x) => x !== 0) ? 1 : 0;
      }
      case "ROUND":
      case "ROUNDUP":
      case "ROUNDDOWN": {
        if (args.length !== 2) throw new FormulaError(`${name} butuh 2 argumen`);
        const x = this.scalar(args[0], name);
        const d = this.scalar(args[1], name);
        if (!Number.isInteger(d) || Math.abs(d) > 15) throw new FormulaError(`digit ${name} harus bilangan bulat −15..15`);
        if (name === "ROUNDUP") return roundUpAway(x, d);
        if (name === "ROUNDDOWN") return roundDownToward(x, d);
        return roundHalfAway(x, d);
      }
      case "ABS": {
        if (args.length !== 1) throw new FormulaError("ABS butuh 1 argumen");
        return Math.abs(this.scalar(args[0], "ABS"));
      }
      case "SQRT": {
        if (args.length !== 1) throw new FormulaError("SQRT butuh 1 argumen");
        const x = this.scalar(args[0], "SQRT");
        if (x < 0) throw new FormulaError("SQRT dari angka negatif");
        return Math.sqrt(x);
      }
      case "POWER": {
        if (args.length !== 2) throw new FormulaError("POWER butuh 2 argumen");
        const a = this.scalar(args[0], "POWER");
        const b = this.scalar(args[1], "POWER");
        const out = Math.pow(a, b);
        if (!isFinite(out)) throw new FormulaError("hasil POWER bukan angka berhingga");
        return out;
      }
      case "PI": {
        if (args.length !== 0) throw new FormulaError("PI tidak memakai argumen");
        return Math.PI;
      }
      default:
        throw new FormulaError(`fungsi "${n.name}" tidak dikenal`);
    }
  }
}

// ---------- konteks → lingkungan ----------

const EMPTY_CELLS: ReadonlyMap<string, number | string> = new Map();
const cellCache = new WeakMap<object, Map<string, number | string>>();

/** Normalisasi kunci sel: huruf besar, tanpa "$" dan spasi. */
const normCellKey = (key: string): string => key.replace(/[$ \t]/g, "").toUpperCase();

function normalizedCells(ctx: FormulaContext): Map<string, number | string> {
  const cells = ctx.cells;
  if (!cells || typeof (cells as Map<string, number | string>).entries !== "function") return new Map(EMPTY_CELLS);
  const cached = cellCache.get(cells as object);
  if (cached) return cached;
  const m = new Map<string, number | string>();
  for (const [k, v] of cells) m.set(normCellKey(k), v);
  cellCache.set(cells as object, m);
  return m;
}

function knownNamesOf(ctx: FormulaContext): Set<string> {
  const out = new Set<string>(FUNCTION_NAMES);
  if (isRecord(ctx.params)) for (const k of Object.keys(ctx.params)) out.add(k);
  if (isRecord(ctx.sheets)) for (const k of Object.keys(ctx.sheets)) out.add(k);
  out.add("PI");
  return out;
}

/**
 * Nama yang dikenal lexer, sudah huruf kecil. Di-cache per identitas konteks
 * dan per peta alias: satu tabel volume mengevaluasi ribuan rumus dengan
 * konteks dan kunci alias yang sama, jadi set ini tidak perlu dibangun ulang.
 * Asumsi imutabilitas sama dengan `cellCache` di atas (konteks tidak diubah
 * di tempat setelah dipakai).
 */
const baseLowerCache = new WeakMap<object, Set<string>>();
const aliasLowerCache = new WeakMap<object, { base: Set<string>; set: Set<string> }>();
function knownLowerOf(ctx: FormulaContext, aliases?: ReadonlyMap<string, string>): Set<string> {
  let base = baseLowerCache.get(ctx as object);
  if (!base) {
    base = new Set<string>();
    for (const n of knownNamesOf(ctx)) base.add(n.toLowerCase());
    baseLowerCache.set(ctx as object, base);
  }
  if (!aliases || aliases.size === 0) return base;
  let merged = aliasLowerCache.get(aliases as object);
  if (!merged || merged.base !== base) {
    merged = { base, set: new Set(base) };
    for (const k of aliases.keys()) merged.set.add(k.toLowerCase());
    aliasLowerCache.set(aliases as object, merged);
  }
  return merged.set;
}

function makeEnv(ctx: FormulaContext, lookup?: (key: string) => number | string | undefined, aliases?: ReadonlyMap<string, string>): EvalEnv {
  const mode = modeOf(ctx);
  const cell = (ref: CellRef): number | string | undefined => {
    if (ref.sheet) {
      const sh = findOwn(ctx.sheets, ref.sheet);
      if (!sh) throw new FormulaError(`sheet "${ref.sheet}" tidak ditemukan`);
      return normalizedCells(sh).get(ref.key);
    }
    const letter = /^[A-Z]+/.exec(ref.key)?.[0];
    if (letter && ctx.deletedColumns?.has(letter))
      throw new FormulaError(`rujukan ${ref.key} menunjuk kolom ${letter} yang sudah dihapus`);
    if (lookup) {
      const v = lookup(ref.key);
      if (v !== undefined) return v;
    }
    return normalizedCells(ctx).get(ref.key);
  };
  return {
    mode,
    cell,
    param: (name) => {
      const target = aliases?.get(name.toUpperCase());
      const v = target && lookup ? lookup(target) : findOwn(ctx.params, name);
      return typeof v === "number" ? v : undefined;
    },
    structured: (table, col) => {
      const t = findOwn(ctx.sheets, table);
      if (!t) throw new FormulaError(`tabel/sheet "${table}" tidak ditemukan`);
      const pv = findOwn(t.params, col);
      if (typeof pv === "number") return pv;
      const cells = normalizedCells(t);
      const prefix = `${col.toUpperCase()}:`;
      const values: number[] = [];
      for (const [k, v] of cells) {
        if (!k.startsWith(prefix)) continue;
        if (typeof v === "number") {
          if (isFinite(v)) values.push(v);
          continue;
        }
        const p = parseNumberToken(v.trim(), mode);
        if (p.ok && p.value !== undefined) values.push(p.value);
      }
      if (values.length) return { k: "range", values, label: `${table}[${col}]` };
      const direct = cells.get(col.toUpperCase());
      if (direct !== undefined) {
        if (typeof direct === "number") {
          if (isFinite(direct)) return direct;
        } else {
          const p = parseNumberToken(direct.trim(), mode);
          if (p.ok && p.value !== undefined) return p.value;
        }
      }
      throw new FormulaError(`tabel "${table}" tidak punya kolom "${col}"`);
    },
  };
}

/** Siapkan sumber: trim, buang "=" awal, tolak kosong/terlalu panjang. */
function prepare(expr: string): string {
  if (typeof expr !== "string") throw new FormulaError("ekspresi bukan teks");
  const trimmed = expr.trim();
  if (trimmed.length > VOLUME_MAX_EXPR_LEN) throw new FormulaError(`ekspresi melebihi ${VOLUME_MAX_EXPR_LEN} karakter`);
  const s = trimmed.startsWith("=") ? trimmed.slice(1).trim() : trimmed;
  if (!s) throw new FormulaError("ekspresi kosong");
  return s;
}

function evaluateWith(expr: string, ctx: FormulaContext, lookup?: (key: string) => number | string | undefined, aliases?: ReadonlyMap<string, string>): FormulaEvaluation {
  try {
    const src = prepare(expr);
    const env = makeEnv(ctx, lookup, aliases);
    const tokens = new Lexer(src, knownLowerOf(ctx, aliases), env.mode).tokenize();
    const ast = new Parser(tokens).parse();
    const value = new Evaluator(env).eval(ast);
    if (isRange(value)) throw new FormulaError("hasil rumus berupa rentang, bukan angka");
    if (!isFinite(value)) throw new FormulaError("hasil rumus bukan angka berhingga");
    return { ok: true, value };
  } catch (e) {
    if (e instanceof FormulaError) return { ok: false, error: e.message };
    return { ok: false, error: `rumus tidak dapat dihitung: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * Nilai satu ekspresi rumus secara aman. Tata bahasa:
 * angka (desimal koma/titik), sel `B2`/`$B$2`, rentang `C3:C8`, operator
 * `+ - * × / ^ %`, kurung, parameter bernama, tabel terstruktur `Tabel[Kolom]`,
 * lintas sheet `Sheet!B2`/`'Nama Sheet'!B2`, pembanding `= <> < > <= >=`.
 * Fungsi: SUM, AVERAGE, MIN, MAX, COUNT, ROUND, ROUNDUP, ROUNDDOWN, ABS, SQRT,
 * POWER, IF (malas), AND, OR, PI.
 * Tidak pernah menjalankan kode, membaca berkas atau jaringan.
 */
export function evaluateFormula(expr: string, ctx: FormulaContext = {}): FormulaEvaluation {
  return evaluateWith(expr, ctx);
}

// ---------- kumpulan rumus saling bergantung (kontrak siklus bersama A4) ----------

export interface FormulaSetEntry {
  /** Kunci sel ternormalisasi, mis. "B2". */
  key: string;
  /** Ekspresi, mis. "=A1*2". */
  expr: string;
  /** Alias nama kolom dalam baris sel ini, dipetakan ke alamat A1. */
  aliases?: ReadonlyMap<string, string>;
}

export interface FormulaSetResult {
  /** Hasil per kunci (urut masukan pertama kali ditemukan). */
  results: Map<string, FormulaEvaluation>;
  /** Siklus terdeteksi, dinormalkan (kunci terkecil lebih dulu, kunci awal diulang di akhir). */
  cycles: string[][];
}

/**
 * Evaluasi sekumpulan rumus yang boleh saling merujuk, dengan DETEKSI SIKLUS.
 * Ini kontrak tingkat sel yang melengkapi graf referensi A4: A4 mencegah siklus
 * antarbaris/pekerjaan/sheet sebelum memanggil; di sini siklus antarsel rumus
 * pada satu tabel dideteksi tanpa rekursi tak berujung. Nilai sel di luar
 * kumpulan rumus dibaca dari `ctx.cells` apa adanya (teks tidak pernah dijalankan).
 */
export function evaluateFormulaSet(entries: readonly FormulaSetEntry[], ctx: FormulaContext = {}): FormulaSetResult {
  const exprs = new Map<string, FormulaSetEntry>();
  for (const e of entries) exprs.set(normCellKey(e.key), e);
  const results = new Map<string, FormulaEvaluation>();
  const cycles: string[][] = [];
  const cycleKeys = new Set<string>();
  const visiting: string[] = [];

  const normalizeCycle = (cycle: string[]): string[] => {
    const open = cycle.slice(0, -1);
    let min = 0;
    for (let i = 1; i < open.length; i++) if (open[i].localeCompare(open[min]) < 0) min = i;
    const rot = [...open.slice(min), ...open.slice(0, min)];
    return [...rot, rot[0]];
  };

  const resolve = (rawKey: string): number | string | undefined => {
    const key = normCellKey(rawKey);
    const expr = exprs.get(key);
    if (expr === undefined) return normalizedCells(ctx).get(key);
    const cached = results.get(key);
    if (cached) {
      if (cached.ok) return cached.value;
      throw new FormulaError(cached.error);
    }
    const at = visiting.indexOf(key);
    if (at >= 0) {
      const cycle = normalizeCycle([...visiting.slice(at), key]);
      const sig = cycle.join("→");
      if (!cycleKeys.has(sig)) {
        cycleKeys.add(sig);
        cycles.push(cycle);
      }
      throw new FormulaError(`referensi melingkar: ${cycle.join(" → ")}`);
    }
    if (visiting.length >= FORMULA_MAX_DEPTH) {
      throw new FormulaError(`rantai rumus terlalu panjang (batas ${FORMULA_MAX_DEPTH})`);
    }
    visiting.push(key);
    try {
      const r = evaluateWith(expr.expr, ctx, resolve, expr.aliases);
      results.set(key, r);
      if (!r.ok) throw new FormulaError(r.error);
      return r.value;
    } finally {
      visiting.pop();
    }
  };

  for (const key of exprs.keys()) {
    if (results.has(key)) continue;
    try {
      resolve(key);
    } catch {
      // Hasil galat sudah (atau akan) tersimpan saat kunci itu dievaluasi.
      if (!results.has(key)) results.set(key, { ok: false, error: "rumus tidak dapat dihitung" });
    }
  }
  return { results, cycles };
}

// ---------- sel tabel fleksibel ----------

/**
 * Nilai satu sel tabel sesuai tipe kolomnya. Ekspresi asli (`raw`) SELALU
 * dipertahankan; nilai hasil ada di `value` dan status di `status`/`msg`.
 * Kosong tidak pernah menjadi 0. Tidak mengubah objek masukan.
 */
export function evaluateTableCell(cell: VolumeCell, column: VolumeColumn, ctx: FormulaContext = {}, evaluated?: FormulaEvaluation): VolumeCell {
  const out: VolumeCell = { ...(cell ?? {}) };
  if (!column || typeof column !== "object") return out;
  const raw = typeof out.raw === "string" ? out.raw : "";
  if (!raw.trim()) {
    // Kosong ≠ nol: nilai lama tanpa status galat dibiarkan (data lama berbasis
    // value). Sel yang sudah ditandai galat tidak boleh mempropagasikan angka
    // basi ke sel rumus lain lewat peta dasar evaluator tabel.
    if (out.status === "error") out.value = null;
    return out;
  }
  switch (column.type) {
    case "text": {
      out.value = raw;
      out.status = "ok";
      delete out.msg;
      return out;
    }
    case "choice": {
      const v = raw.trim();
      if (column.options && !column.options.includes(v)) {
        out.status = "error";
        // Nilai lama yang mungkin masih menempel bukan pilihan sekarang.
        out.value = null;
        out.msg = `pilihan "${v}" tidak ada di daftar kolom`;
      } else {
        out.value = v;
        out.status = "ok";
        delete out.msg;
      }
      return out;
    }
    case "formula":
    case "number":
    case "percent":
    case "unit": {
      const r = evaluated ?? evaluateFormula(raw, ctx);
      if (!r.ok) {
        out.value = null;
        out.status = "error";
        out.msg = r.error;
        return out;
      }
      out.value = r.value;
      if (column.type === "unit") {
        const unit = (out.unit ?? column.unit ?? "").trim();
        if (!unit) {
          out.status = "warn";
          out.msg = "satuan kolom kosong";
        } else {
          out.unit = unit;
          out.status = "ok";
          delete out.msg;
        }
      } else {
        out.status = "ok";
        delete out.msg;
      }
      return out;
    }
    case "reference":
    case "bim":
      // Tanpa konteks proyek evaluator tabel tidak dapat menyelesaikan ulang
      // referensi; nilai tersimpan dipertahankan selama tidak berstatus galat.
      // Sel galat (mis. revisi menandai target tak terselesaikan) tidak boleh
      // menyumbang angka cache lama ke rumus turunan.
      if (out.status === "error") out.value = null;
      return out;
    default:
      return out;
  }
}
