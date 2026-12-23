// SAFE EXCEL-COMPATIBLE FORMULA ENGINE — Titik Rancang Estimator 2027 (Requirement 4 & 5)
// 100% deterministik (Tokenizer + Recursive-Descent AST), TANPA eval / new Function / eksekusi kode bebas.
// Mendukung pemisah argumen ';' (Excel Indonesia) maupun ',', desimal koma Indonesia & titik internasional,
// referensi sel relatif/absolut (A1, $A$1, A$1, $A1), rentang (A1:B10), lintas-baris & lintas-sheet ('Struktur'!F5),
// parameter bernama (PJG, LBR, TINGGI, LUAS, JML, KOEFISIEN, BUKAAN, parameter kustom),
// fungsi lengkap Excel, deteksi referensi melingkar (#CYCLE!) dan referensi hilang (#REF! / #NAME?).

export type ExcelErrorCode = "#SYNTAX!" | "#DIV/0!" | "#REF!" | "#NAME?" | "#CYCLE!" | "#VALUE!" | "#EMPTY!";

export type FormulaScalar = number | string | boolean;

export interface FormulaEvalOutcome {
  ok: boolean;
  value: number | null;
  rawResult?: FormulaScalar;
  errorCode?: ExcelErrorCode;
  message?: string;
  deps: string[];
}

export interface SpreadsheetEvalContext {
  /** Baca nilai sel pada sheet saat ini atau sheet lain (mis. sheetName undefined = sheet aktif). */
  getCell?: (col: number, row: number, sheetName?: string) => number | string | null | undefined;
  /** Baca parameter bernama (mis. PJG, LBR, TINGGI, JML, KOEFISIEN, BUKAAN, atau parameter proyek). */
  getParam?: (name: string) => number | null | undefined;
  /** Kumpulan kunci sel yang sedang dievaluasi untuk mendeteksi siklus melingkar (#CYCLE!). */
  visiting?: Set<string>;
  /** Identitas sel saat ini (mis. "VOL!K5") untuk deteksi siklus diri. */
  selfKey?: string;
}

export const EXCEL_FUNCTIONS_CATALOG: { name: string; signature: string; desc: string }[] = [
  { name: "SUM", signature: "SUM(nilai1; [nilai2]; ...)", desc: "Menjumlahkan angka atau rentang sel" },
  { name: "SUMIF", signature: "SUMIF(rentang; kriteria; [rentang_jumlah])", desc: "Menjumlahkan sel yang memenuhi satu kriteria" },
  { name: "SUMIFS", signature: "SUMIFS(rentang_jumlah; rentang1; kriteria1; ...)", desc: "Menjumlahkan sel yang memenuhi banyak kriteria" },
  { name: "SUMPRODUCT", signature: "SUMPRODUCT(rentang1; [rentang2]; ...)", desc: "Menjumlahkan hasil perkalian antar elemen rentang" },
  { name: "IF", signature: "IF(kondisi; nilai_benar; [nilai_salah])", desc: "Percabangan logika bersyarat" },
  { name: "IFERROR", signature: "IFERROR(nilai; nilai_jika_galat)", desc: "Mengembalikan nilai alternatif bila ekspresi galat" },
  { name: "AND", signature: "AND(logika1; [logika2]; ...)", desc: "Benar bila seluruh kondisi terpenuhi" },
  { name: "OR", signature: "OR(logika1; [logika2]; ...)", desc: "Benar bila salah satu kondisi terpenuhi" },
  { name: "NOT", signature: "NOT(logika)", desc: "Membalik nilai logika" },
  { name: "ROUND", signature: "ROUND(angka; jumlah_desimal)", desc: "Membulatkan angka ke jumlah desimal terdekat" },
  { name: "ROUNDUP", signature: "ROUNDUP(angka; jumlah_desimal)", desc: "Membulatkan angka menjauhi nol (ke atas)" },
  { name: "ROUNDDOWN", signature: "ROUNDDOWN(angka; jumlah_desimal)", desc: "Membulatkan angka mendekati nol (ke bawah)" },
  { name: "MIN", signature: "MIN(nilai1; [nilai2]; ...)", desc: "Nilai terkecil dalam daftar/rentang" },
  { name: "MAX", signature: "MAX(nilai1; [nilai2]; ...)", desc: "Nilai terbesar dalam daftar/rentang" },
  { name: "AVERAGE", signature: "AVERAGE(nilai1; [nilai2]; ...)", desc: "Rata-rata aritmetika angka dalam daftar/rentang" },
  { name: "COUNT", signature: "COUNT(nilai1; [nilai2]; ...)", desc: "Menghitung jumlah sel berisi angka" },
  { name: "COUNTIF", signature: "COUNTIF(rentang; kriteria)", desc: "Menghitung jumlah sel yang memenuhi kriteria" },
  { name: "ABS", signature: "ABS(angka)", desc: "Nilai mutlak (positif)" },
  { name: "SQRT", signature: "SQRT(angka)", desc: "Akar kuadrat" },
  { name: "POWER", signature: "POWER(angka; pangkat)", desc: "Pangkat eksponensial" },
  { name: "MOD", signature: "MOD(angka; pembagi)", desc: "Sisa hasil bagi" },
  { name: "INT", signature: "INT(angka)", desc: "Pembulatan ke bilangan bulat bawah" },
  { name: "CEILING", signature: "CEILING(angka; kelipatan)", desc: "Bulatkan ke atas pada kelipatan terdekat" },
  { name: "FLOOR", signature: "FLOOR(angka; kelipatan)", desc: "Bulatkan ke bawah pada kelipatan terdekat" },
  { name: "PI", signature: "PI()", desc: "Konstanta lingkaran π (3,14159265...)" },
  { name: "SIN", signature: "SIN(radian)", desc: "Sinus sudut dalam radian" },
  { name: "COS", signature: "COS(radian)", desc: "Kosinus sudut dalam radian" },
  { name: "TAN", signature: "TAN(radian)", desc: "Tangen sudut dalam radian" },
  { name: "RADIANS", signature: "RADIANS(derajat)", desc: "Konversi derajat ke radian" },
  { name: "DEGREES", signature: "DEGREES(radian)", desc: "Konversi radian ke derajat" },
  { name: "LN", signature: "LN(angka)", desc: "Logaritma natural" },
  { name: "LOG10", signature: "LOG10(angka)", desc: "Logaritma basis 10" },
  { name: "EXP", signature: "EXP(angka)", desc: "Eksponensial e^x" },
];

/** Parser angka pintar: mengenali format Indonesia ("1.250.000,50" / "12,5") & Internasional ("1,250,000.50" / "12.5"). */
export function parseSmartNumber(input: unknown): number | null {
  if (typeof input === "number") return Number.isFinite(input) ? input : null;
  if (typeof input !== "string") return null;
  let s = input
    .trim()
    .replace(/^(?:Rp\.?\s*|IDR\s*)/i, "")
    .replace(/\s+/g, "");
  if (!s) return null;
  let neg = false;
  if (s.startsWith("(") && s.endsWith(")")) {
    neg = true;
    s = s.slice(1, -1);
  } else if (s.startsWith("-")) {
    neg = true;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }
  let pct = false;
  if (s.endsWith("%")) {
    pct = true;
    s = s.slice(0, -1);
  }
  if (!s || !/^[0-9.,]+$/.test(s)) return null;

  let normalized = s;
  const hasDot = s.includes(".");
  const hasComma = s.includes(",");

  if (hasDot && hasComma) {
    const lastDot = s.lastIndexOf(".");
    const lastComma = s.lastIndexOf(",");
    if (lastComma > lastDot) {
      // Format Indonesia: 1.250.000,50
      if (!/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) return null;
      normalized = s.replace(/\./g, "").replace(",", ".");
    } else {
      // Format Internasional: 1,250,000.50
      if (!/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return null;
      normalized = s.replace(/,/g, "");
    }
  } else if (hasComma) {
    if (/^\d{1,3}(,\d{3})+$/.test(s) && s.split(",").length > 2) {
      normalized = s.replace(/,/g, "");
    } else {
      const parts = s.split(",");
      if (parts.length > 2) return null;
      normalized = parts.join(".");
    }
  } else if (hasDot) {
    if (/^\d{1,3}(\.\d{3})+$/.test(s) && s.split(".").length > 2) {
      normalized = s.replace(/\./g, "");
    }
  }

  const n = Number(normalized);
  if (!Number.isFinite(n)) return null;
  const signed = neg ? -n : n;
  return pct ? signed / 100 : signed;
}

export function colToIndex(letters: string): number {
  let n = 0;
  const up = letters.toUpperCase();
  for (let i = 0; i < up.length; i++) n = n * 26 + (up.charCodeAt(i) - 64);
  return n - 1;
}

export function indexToCol(idx: number): string {
  let n = idx + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export interface CellCoord {
  sheet?: string;
  col: number;
  row: number;
  absCol: boolean;
  absRow: boolean;
}

type Token =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "op"; v: string }
  | { t: "cmp"; v: string }
  | { t: "lp" }
  | { t: "rp" }
  | { t: "sep" }
  | { t: "colon" }
  | { t: "cell"; ref: CellCoord; raw: string }
  | { t: "ident"; name: string };

export class FormulaAbort extends Error {
  constructor(
    public code: ExcelErrorCode,
    message: string,
  ) {
    super(message);
  }
}
const EvalAbort = FormulaAbort;
type EvalAbort = FormulaAbort;

function parseCellToken(sheet: string | undefined, text: string): CellCoord | null {
  const m = /^(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,5})$/.exec(text);
  if (!m) return null;
  return {
    ...(sheet ? { sheet } : {}),
    absCol: m[1] === "$",
    col: colToIndex(m[2]),
    absRow: m[3] === "$",
    row: Number(m[4]) - 1,
  };
}

function tokenizeExcel(expr: string): Token[] {
  const s = expr.trim();
  if (!s) throw new EvalAbort("#EMPTY!", "Rumus kosong");
  // Deteksi apakah pemisah argumen memakai ';' — bila ada ';', maka ',' di dalam angka selalu desimal Indonesia!
  const hasSemi = s.includes(";");
  const out: Token[] = [];
  let i = 0;

  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    // String literal "..."
    if (ch === '"') {
      let j = i + 1;
      let val = "";
      while (j < s.length) {
        if (s[j] === '"' && s[j + 1] === '"') {
          val += '"';
          j += 2;
        } else if (s[j] === '"') {
          break;
        } else {
          val += s[j++];
        }
      }
      if (j >= s.length) throw new EvalAbort("#SYNTAX!", "Tanda kutip teks belum ditutup");
      out.push({ t: "str", v: val });
      i = j + 1;
      continue;
    }
    // Referensi lintas sheet bertanda kutip tunggal: 'Nama Sheet'!$A$1
    if (ch === "'") {
      let j = i + 1;
      let sheet = "";
      while (j < s.length) {
        if (s[j] === "'" && s[j + 1] === "'") {
          sheet += "'";
          j += 2;
        } else if (s[j] === "'") {
          break;
        } else {
          sheet += s[j++];
        }
      }
      if (j >= s.length || s[j + 1] !== "!") throw new EvalAbort("#SYNTAX!", "Referensi nama sheet tidak lengkap");
      let k = j + 2;
      while (k < s.length && /[$A-Za-z0-9]/.test(s[k])) k++;
      const cellStr = s.slice(j + 2, k);
      const parsed = parseCellToken(sheet, cellStr);
      if (!parsed) throw new EvalAbort("#REF!", `Alamat sel "${cellStr}" pada sheet '${sheet}' tidak sah`);
      out.push({ t: "cell", ref: parsed, raw: `'${sheet}'!${cellStr}` });
      i = k;
      continue;
    }
    // Angka (termasuk desimal koma bila bukan pemisah argumen fungsi)
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < s.length) {
        const c = s[j];
        if (/[0-9.]/.test(c)) {
          j++;
          continue;
        }
        if (c === ",") {
          // Bila rumus memakai ';', koma setelah digit diikuti digit adalah desimal Indonesia (mis. 12,5).
          // Bila tanpa ';' dan bukan di dalam kurung fungsi berargumen koma, coba baca sebagai desimal bila valid.
          if (hasSemi && /[0-9]/.test(s[j + 1] ?? "")) {
            j++;
            continue;
          }
          // Tanpa ';': cek apakah kita sedang di luar fungsi atau hanya ekspresi matematika sederhana (=2*3,5)
          const hasFuncBefore = out.some((tk) => tk.t === "ident");
          if (!hasFuncBefore && /[0-9]/.test(s[j + 1] ?? "")) {
            j++;
            continue;
          }
        }
        break;
      }
      const rawNum = s.slice(i, j);
      const v = parseSmartNumber(rawNum);
      if (v === null) throw new EvalAbort("#SYNTAX!", `Angka "${rawNum}" tidak dikenali`);
      out.push({ t: "num", v });
      i = j;
      continue;
    }
    // Identifier, fungsi, parameter bernama, atau alamat sel ($A$1, B12, Sheet1!A1)
    if (/[$A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < s.length && /[$A-Za-z0-9_.]/.test(s[j])) j++;
      const word = s.slice(i, j);
      if (s[j] === "!") {
        let k = j + 1;
        while (k < s.length && /[$A-Za-z0-9]/.test(s[k])) k++;
        const cellStr = s.slice(j + 1, k);
        const parsed = parseCellToken(word, cellStr);
        if (!parsed) throw new EvalAbort("#REF!", `Alamat sel "${word}!${cellStr}" tidak sah`);
        out.push({ t: "cell", ref: parsed, raw: `${word}!${cellStr}` });
        i = k;
        continue;
      }
      // Jika diikuti '(' berarti panggilan fungsi (mis. LOG10(...)) -> perlakukan sebagai ident, BUKAN sel LOG10!
      if (s[j] !== "(") {
        const cell = parseCellToken(undefined, word);
        if (cell) {
          out.push({ t: "cell", ref: cell, raw: word });
          i = j;
          continue;
        }
      }
      out.push({ t: "ident", name: word });
      i = j;
      continue;
    }
    if (ch === ";") {
      out.push({ t: "sep" });
      i++;
      continue;
    }
    if (ch === ",") {
      out.push({ t: "sep" });
      i++;
      continue;
    }
    if (ch === ":") {
      // ':' antara dua referensi sel adalah rentang A1:A10; selain itu pembagian gaya Indonesia
      const prev = out[out.length - 1];
      if (prev?.t === "cell") out.push({ t: "colon" });
      else out.push({ t: "op", v: "/" });
      i++;
      continue;
    }
    if (ch === "(") {
      out.push({ t: "lp" });
      i++;
      continue;
    }
    if (ch === ")") {
      out.push({ t: "rp" });
      i++;
      continue;
    }
    if (ch === "<" && s[i + 1] === ">") {
      out.push({ t: "cmp", v: "<>" });
      i += 2;
      continue;
    }
    if ((ch === "<" || ch === ">") && s[i + 1] === "=") {
      out.push({ t: "cmp", v: `${ch}=` });
      i += 2;
      continue;
    }
    if (ch === "<" || ch === ">" || ch === "=") {
      out.push({ t: "cmp", v: ch });
      i++;
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "^" || ch === "%" || ch === "×") {
      out.push({ t: "op", v: ch === "×" ? "*" : ch });
      i++;
      continue;
    }
    throw new EvalAbort("#SYNTAX!", `Karakter "${ch}" tidak dikenali dalam rumus`);
  }
  return out;
}

type EvalValue = FormulaScalar | FormulaScalar[];

function toNum(v: EvalValue): number {
  if (Array.isArray(v)) throw new EvalAbort("#VALUE!", "Rentang sel tidak dapat dipakai langsung tanpa fungsi agregasi");
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new EvalAbort("#VALUE!", "Nilai bukan angka berhingga");
    return v;
  }
  if (typeof v === "boolean") return v ? 1 : 0;
  const parsed = parseSmartNumber(v);
  if (parsed === null) throw new EvalAbort("#VALUE!", `Teks "${v}" tidak dapat dikonversi ke angka`);
  return parsed;
}

function toBool(v: EvalValue): boolean {
  if (Array.isArray(v)) return v.some((x) => Boolean(x));
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  return v.trim().toLowerCase() === "true" || v.trim() === "1";
}

function matchesCriteria(cellVal: FormulaScalar, critRaw: FormulaScalar): boolean {
  if (typeof critRaw === "number") return typeof cellVal === "number" && Math.abs(cellVal - critRaw) < 1e-9;
  if (typeof critRaw === "boolean") return Boolean(cellVal) === critRaw;
  const crit = String(critRaw).trim();
  const m = /^(<>|>=|<=|>|<|=)(.*)$/.exec(crit);
  const op = m ? m[1] : "=";
  const rhsText = m ? m[2].trim() : crit;
  const rhsNum = parseSmartNumber(rhsText);
  const lhsNum = typeof cellVal === "number" ? cellVal : parseSmartNumber(String(cellVal));

  if (rhsNum !== null && lhsNum !== null) {
    if (op === "=") return Math.abs(lhsNum - rhsNum) < 1e-9;
    if (op === "<>") return Math.abs(lhsNum - rhsNum) >= 1e-9;
    if (op === ">") return lhsNum > rhsNum;
    if (op === "<") return lhsNum < rhsNum;
    if (op === ">=") return lhsNum >= rhsNum;
    if (op === "<=") return lhsNum <= rhsNum;
  }
  const ls = String(cellVal).toLowerCase();
  const rs = rhsText.toLowerCase();
  if (op === "=") return ls === rs;
  if (op === "<>") return ls !== rs;
  return ls.localeCompare(rs) * (op.startsWith(">") ? 1 : -1) > 0;
}

function roundMode(val: number, digits: number, mode: "nearest" | "up" | "down"): number {
  const f = 10 ** Math.trunc(digits);
  if (!Number.isFinite(f) || f === 0) return val;
  const scaled = val * f;
  if (mode === "nearest") return Math.round(scaled) / f;
  if (mode === "up") return (scaled >= 0 ? Math.ceil(scaled - 1e-12) : Math.floor(scaled + 1e-12)) / f;
  return Math.trunc(scaled) / f;
}

/** Evaluasi ekspresi rumus Excel secara aman tanpa eksekusi kode bebas. */
export function evaluateExcelFormula(rawExpr: string, ctx: SpreadsheetEvalContext = {}): FormulaEvalOutcome {
  const deps: string[] = [];
  const visiting = ctx.visiting ?? new Set<string>();
  if (ctx.selfKey) {
    if (visiting.has(ctx.selfKey)) {
      return { ok: false, value: null, errorCode: "#CYCLE!", message: `Referensi melingkar terdeteksi pada ${ctx.selfKey}`, deps };
    }
    visiting.add(ctx.selfKey);
  }

  try {
    const clean = String(rawExpr ?? "").trim().replace(/^=/, "");
    if (clean.includes("#REF!")) throw new EvalAbort("#REF!", "Baris yang dirujuk rumus sudah dihapus");
    const tokens = tokenizeExcel(clean);
    let pos = 0;

    /** Setelah argumen gagal di tengah, loncat ke akhir argumen itu agar cabang lain tetap terbaca. */
    const skipArg = (from: number) => {
      pos = from;
      for (let d = 0; pos < tokens.length; pos++) {
        const t = tokens[pos].t;
        if (t === "lp") d++;
        else if (t === "rp") { if (d === 0) return; d--; }
        else if (t === "sep" && d === 0) return;
      }
    };
    const peek = () => tokens[pos];
    const next = () => tokens[pos++];

    const readSingleCell = (ref: CellCoord, rawLabel: string): FormulaScalar => {
      deps.push(rawLabel);
      if (!ctx.getCell) throw new EvalAbort("#REF!", `Referensi sel ${rawLabel} tidak tersedia pada konteks ini`);
      const v = ctx.getCell(ref.col, ref.row, ref.sheet);
      if (v === undefined || v === null || v === "") {
        throw new EvalAbort("#REF!", `Sel ${rawLabel} kosong atau tidak ditemukan (kosong ≠ 0)`);
      }
      return v;
    };

    const readCellRange = (a: CellCoord, b: CellCoord): FormulaScalar[] => {
      if ((a.sheet ?? "") !== (b.sheet ?? "")) throw new EvalAbort("#REF!", "Rentang lintas dua sheet berbeda tidak sah");
      if (!ctx.getCell) throw new EvalAbort("#REF!", "Konteks tabel tidak tersedia untuk rentang sel");
      const r0 = Math.min(a.row, b.row);
      const r1 = Math.max(a.row, b.row);
      const c0 = Math.min(a.col, b.col);
      const c1 = Math.max(a.col, b.col);
      if ((r1 - r0 + 1) * (c1 - c0 + 1) > 25000) throw new EvalAbort("#VALUE!", "Rentang melebihi batas 25.000 sel");
      const vals: FormulaScalar[] = [];
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const label = `${a.sheet ? `'${a.sheet}'!` : ""}${indexToCol(c)}${r + 1}`;
          deps.push(label);
          const v = ctx.getCell(c, r, a.sheet);
          if (v !== undefined && v !== null && v !== "") vals.push(v);
        }
      }
      return vals;
    };

    function parseExpr(): EvalValue {
      let left = parseAddSub();
      while (peek()?.t === "cmp") {
        const op = (next() as { t: "cmp"; v: string }).v;
        const right = parseAddSub();
        if (typeof left === "string" && typeof right === "string") {
          const l = left.toLowerCase();
          const r = right.toLowerCase();
          left = op === "=" ? l === r : op === "<>" ? l !== r : op === ">" ? l > r : op === "<" ? l < r : op === ">=" ? l >= r : l <= r;
        } else {
          const ln = toNum(left);
          const rn = toNum(right);
          left =
            op === "="
              ? Math.abs(ln - rn) < 1e-9
              : op === "<>"
                ? Math.abs(ln - rn) >= 1e-9
                : op === ">"
                  ? ln > rn
                  : op === "<"
                    ? ln < rn
                    : op === ">="
                      ? ln >= rn
                      : ln <= rn;
        }
      }
      return left;
    }

    function parseAddSub(): EvalValue {
      let left = parseMulDiv();
      while (peek()?.t === "op" && ((peek() as { v: string }).v === "+" || (peek() as { v: string }).v === "-")) {
        const op = (next() as { t: "op"; v: string }).v;
        const right = parseMulDiv();
        left = op === "+" ? toNum(left) + toNum(right) : toNum(left) - toNum(right);
      }
      return left;
    }

    function parseMulDiv(): EvalValue {
      let left = parsePower();
      while (peek()?.t === "op" && ((peek() as { v: string }).v === "*" || (peek() as { v: string }).v === "/")) {
        const op = (next() as { t: "op"; v: string }).v;
        const right = parsePower();
        const ln = toNum(left);
        const rn = toNum(right);
        if (op === "/") {
          if (rn === 0) throw new EvalAbort("#DIV/0!", "Pembagian dengan nol");
          left = ln / rn;
        } else {
          left = ln * rn;
        }
      }
      return left;
    }

    function parsePower(): EvalValue {
      let base = parsePostfix();
      if (peek()?.t === "op" && (peek() as { v: string }).v === "^") {
        next();
        const exp = parsePower();
        base = Math.pow(toNum(base), toNum(exp));
      }
      return base;
    }

    function parsePostfix(): EvalValue {
      let val = parseUnary();
      while (peek()?.t === "op" && (peek() as { v: string }).v === "%") {
        next();
        val = toNum(val) / 100;
      }
      return val;
    }

    function parseUnary(): EvalValue {
      if (peek()?.t === "op" && ((peek() as { v: string }).v === "-" || (peek() as { v: string }).v === "+")) {
        const op = (next() as { t: "op"; v: string }).v;
        const v = toNum(parseUnary());
        return op === "-" ? -v : v;
      }
      return parsePrimary();
    }

    function parsePrimary(): EvalValue {
      const tk = peek();
      if (!tk) throw new EvalAbort("#SYNTAX!", "Ekspresi rumus belum selesai");

      if (tk.t === "num") {
        next();
        return tk.v;
      }
      if (tk.t === "str") {
        next();
        return tk.v;
      }
      if (tk.t === "lp") {
        next();
        const inner = parseExpr();
        if (peek()?.t !== "rp") throw new EvalAbort("#SYNTAX!", "Tanda kurung tutup ')' tidak ditemukan");
        next();
        return inner;
      }
      if (tk.t === "cell") {
        next();
        if (peek()?.t === "colon") {
          next();
          const endTk = peek();
          if (endTk?.t !== "cell") throw new EvalAbort("#REF!", "Batas akhir rentang sel tidak valid");
          next();
          return readCellRange(tk.ref, endTk.ref);
        }
        return readSingleCell(tk.ref, tk.raw);
      }
      if (tk.t === "ident") {
        next();
        const upper = tk.name.toUpperCase();
        if (peek()?.t === "lp") {
          next(); // consume '('
          return evalFunctionCall(upper);
        }
        if (upper === "TRUE") return true;
        if (upper === "FALSE") return false;
        deps.push(tk.name);
        if (!ctx.getParam) throw new EvalAbort("#NAME?", `Parameter "${tk.name}" tidak dikenal`);
        const pv = ctx.getParam(tk.name);
        if (pv === undefined || pv === null || !Number.isFinite(pv)) {
          throw new EvalAbort("#NAME?", `Parameter "${tk.name}" belum diisi atau tidak ditemukan (kosong ≠ 0)`);
        }
        return pv;
      }
      throw new EvalAbort("#SYNTAX!", "Token rumus tidak diharapkan");
    }

    function evalFunctionCall(fn: string): EvalValue {
      // Penanganan lazy khusus untuk IF dan IFERROR agar cabang tak terpilih tidak menjatuhkan evaluasi!
      if (fn === "IF") {
        const cond = toBool(parseExpr());
        if (peek()?.t !== "sep") throw new EvalAbort("#SYNTAX!", "Fungsi IF memerlukan pemisah argumen");
        next();
        let trueVal: EvalValue = 0;
        let trueErr: EvalAbort | null = null;
        const p1 = pos;
        try {
          trueVal = parseExpr();
        } catch (e) {
          if (e instanceof EvalAbort) { trueErr = e; skipArg(p1); }
          else throw e;
        }
        let falseVal: EvalValue = 0;
        let falseErr: EvalAbort | null = null;
        if (peek()?.t === "sep") {
          next();
          const p2 = pos;
          try {
            falseVal = parseExpr();
          } catch (e) {
            if (e instanceof EvalAbort) { falseErr = e; skipArg(p2); }
            else throw e;
          }
        }
        if (peek()?.t !== "rp") throw new EvalAbort("#SYNTAX!", "Kurung tutup fungsi IF tidak ditemukan");
        next();
        if (cond) {
          if (trueErr) throw trueErr;
          return trueVal;
        }
        if (falseErr) throw falseErr;
        return falseVal;
      }

      if (fn === "IFERROR") {
        let primaryVal: EvalValue | null = null;
        let failed = false;
        const p0 = pos;
        try {
          primaryVal = parseExpr();
        } catch (e) {
          if (e instanceof EvalAbort) { failed = true; skipArg(p0); }
          else throw e;
        }
        if (peek()?.t !== "sep") throw new EvalAbort("#SYNTAX!", "IFERROR membutuhkan argumen cadangan");
        next();
        const fallbackVal = parseExpr();
        if (peek()?.t !== "rp") throw new EvalAbort("#SYNTAX!", "Kurung tutup IFERROR tidak ditemukan");
        next();
        return failed || primaryVal === null ? fallbackVal : primaryVal;
      }

      const args: EvalValue[] = [];
      if (peek()?.t !== "rp") {
        while (true) {
          args.push(parseExpr());
          if (peek()?.t === "sep") {
            next();
            continue;
          }
          break;
        }
      }
      if (peek()?.t !== "rp") throw new EvalAbort("#SYNTAX!", `Kurung tutup fungsi ${fn} tidak ditemukan`);
      next();

      const flatNums = (list: EvalValue[]): number[] => {
        const res: number[] = [];
        for (const item of list) {
          if (Array.isArray(item)) {
            for (const sub of item) {
              const n = typeof sub === "number" ? sub : parseSmartNumber(String(sub));
              if (n !== null) res.push(n);
            }
          } else {
            res.push(toNum(item));
          }
        }
        return res;
      };

      const toArray = (v: EvalValue): FormulaScalar[] => (Array.isArray(v) ? v : [v]);

      switch (fn) {
        case "SUM":
          return flatNums(args).reduce((s, x) => s + x, 0);
        case "AVERAGE":
        case "AVG": {
          const ns = flatNums(args);
          if (!ns.length) throw new EvalAbort("#DIV/0!", "AVERAGE tanpa data numerik");
          return ns.reduce((s, x) => s + x, 0) / ns.length;
        }
        case "MIN": {
          const ns = flatNums(args);
          return ns.length ? Math.min(...ns) : 0;
        }
        case "MAX": {
          const ns = flatNums(args);
          return ns.length ? Math.max(...ns) : 0;
        }
        case "COUNT":
          return flatNums(args).length;
        case "COUNTA":
          return args.reduce<number>((s, a) => s + (Array.isArray(a) ? a.length : 1), 0);
        case "COUNTIF": {
          if (args.length < 2) throw new EvalAbort("#SYNTAX!", "COUNTIF memerlukan (rentang; kriteria)");
          const arr = toArray(args[0]);
          const crit = Array.isArray(args[1]) ? args[1][0] : args[1];
          return arr.filter((x) => matchesCriteria(x, crit)).length;
        }
        case "SUMIF": {
          if (args.length < 2) throw new EvalAbort("#SYNTAX!", "SUMIF memerlukan minimal 2 argumen");
          const range = toArray(args[0]);
          const crit = Array.isArray(args[1]) ? args[1][0] : args[1];
          const sumRange = args[2] !== undefined ? toArray(args[2]) : range;
          let sum = 0;
          for (let idx = 0; idx < range.length; idx++) {
            if (matchesCriteria(range[idx], crit)) {
              const v = sumRange[idx];
              const n = typeof v === "number" ? v : parseSmartNumber(String(v ?? ""));
              if (n !== null) sum += n;
            }
          }
          return sum;
        }
        case "SUMIFS": {
          if (args.length < 3 || args.length % 2 === 0) throw new EvalAbort("#SYNTAX!", "SUMIFS memerlukan (rentang_jumlah; rentang1; kriteria1; ...)");
          const sumRange = toArray(args[0]);
          let sum = 0;
          for (let idx = 0; idx < sumRange.length; idx++) {
            let ok = true;
            for (let p = 1; p < args.length; p += 2) {
              const rArr = toArray(args[p]);
              const critArg = args[p + 1];
              const crit: FormulaScalar = Array.isArray(critArg) ? (critArg[0] ?? "") : critArg;
              if (!matchesCriteria(rArr[idx] ?? "", crit)) {
                ok = false;
                break;
              }
            }
            if (ok) {
              const v = sumRange[idx];
              const n = typeof v === "number" ? v : parseSmartNumber(String(v ?? ""));
              if (n !== null) sum += n;
            }
          }
          return sum;
        }
        case "SUMPRODUCT": {
          if (!args.length) return 0;
          const arrays = args.map((a) => toArray(a).map((v) => (typeof v === "number" ? v : (parseSmartNumber(String(v)) ?? 0))));
          const len = arrays[0].length;
          if (arrays.some((a) => a.length !== len)) throw new EvalAbort("#VALUE!", "Panjang rentang SUMPRODUCT harus sama");
          let total = 0;
          for (let idx = 0; idx < len; idx++) {
            let prod = 1;
            for (const arr of arrays) prod *= arr[idx];
            total += prod;
          }
          return total;
        }
        case "AND":
          return args.every((a) => toBool(a));
        case "OR":
          return args.some((a) => toBool(a));
        case "NOT":
          if (args.length !== 1) throw new EvalAbort("#SYNTAX!", "NOT memerlukan 1 argumen");
          return !toBool(args[0]);
        case "ROUND":
          if (args.length < 1) throw new EvalAbort("#SYNTAX!", "ROUND memerlukan angka");
          return roundMode(toNum(args[0]), args[1] !== undefined ? toNum(args[1]) : 0, "nearest");
        case "ROUNDUP":
          if (args.length < 1) throw new EvalAbort("#SYNTAX!", "ROUNDUP memerlukan angka");
          return roundMode(toNum(args[0]), args[1] !== undefined ? toNum(args[1]) : 0, "up");
        case "ROUNDDOWN":
          if (args.length < 1) throw new EvalAbort("#SYNTAX!", "ROUNDDOWN memerlukan angka");
          return roundMode(toNum(args[0]), args[1] !== undefined ? toNum(args[1]) : 0, "down");
        case "ABS":
          return Math.abs(toNum(args[0]));
        case "INT":
          return Math.floor(toNum(args[0]));
        case "SQRT": {
          const x = toNum(args[0]);
          if (x < 0) throw new EvalAbort("#VALUE!", "SQRT tidak menerima angka negatif");
          return Math.sqrt(x);
        }
        case "POWER":
          return Math.pow(toNum(args[0]), toNum(args[1]));
        case "MOD": {
          const d = toNum(args[1]);
          if (d === 0) throw new EvalAbort("#DIV/0!", "MOD pembagi nol");
          return toNum(args[0]) % d;
        }
        case "CEILING": {
          const x = toNum(args[0]);
          const sig = args[1] !== undefined ? toNum(args[1]) : 1;
          if (sig === 0) return 0;
          return Math.ceil(x / sig) * sig;
        }
        case "FLOOR": {
          const x = toNum(args[0]);
          const sig = args[1] !== undefined ? toNum(args[1]) : 1;
          if (sig === 0) return 0;
          return Math.floor(x / sig) * sig;
        }
        case "PI":
          return Math.PI;
        case "SIN":
          return Math.sin(toNum(args[0]));
        case "COS":
          return Math.cos(toNum(args[0]));
        case "TAN":
          return Math.tan(toNum(args[0]));
        case "ASIN":
          return Math.asin(toNum(args[0]));
        case "ACOS":
          return Math.acos(toNum(args[0]));
        case "ATAN":
          return Math.atan(toNum(args[0]));
        case "RADIANS":
          return (toNum(args[0]) * Math.PI) / 180;
        case "DEGREES":
          return (toNum(args[0]) * 180) / Math.PI;
        case "LN":
          return Math.log(toNum(args[0]));
        case "LOG10":
          return Math.log10(toNum(args[0]));
        case "EXP":
          return Math.exp(toNum(args[0]));
        default:
          throw new EvalAbort("#NAME?", `Fungsi "${fn}" tidak dikenal`);
      }
    }

    const result = parseExpr();
    if (pos < tokens.length) throw new EvalAbort("#SYNTAX!", "Token berlebih di akhir rumus");
    const numeric = typeof result === "boolean" ? (result ? 1 : 0) : toNum(result);
    if (!Number.isFinite(numeric)) throw new EvalAbort("#VALUE!", "Hasil di luar batas angka berhingga");
    return { ok: true, value: numeric, rawResult: Array.isArray(result) ? numeric : result, deps };
  } catch (e) {
    if (e instanceof EvalAbort) {
      return { ok: false, value: null, errorCode: e.code, message: e.message, deps };
    }
    return { ok: false, value: null, errorCode: "#SYNTAX!", message: e instanceof Error ? e.message : "Rumus tidak valid", deps };
  } finally {
    if (ctx.selfKey) visiting.delete(ctx.selfKey);
  }
}

/** Geser referensi sel relatif saat autofill/drag atau copy-paste baris/kolom (menghormati $A$1 absolut!). */
export function shiftFormulaReferences(expr: string, deltaCol: number, deltaRow: number): string {
  if (!expr.trim().startsWith("=")) return expr;
  return expr.replace(/('(?:[^']|'')*'!|[A-Za-z0-9_]+!)?(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,5})(?!\s*\()/g, (full, sheetPrefix, absC, colStr, absR, rowStr) => {
    const c = colToIndex(colStr);
    const r = Number(rowStr) - 1;
    const nextC = absC === "$" ? c : Math.max(0, c + deltaCol);
    const nextR = absR === "$" ? r : Math.max(0, r + deltaRow);
    return `${sheetPrefix ?? ""}${absC}${indexToCol(nextC)}${absR}${nextR + 1}`;
  });
}

/** Autocomplete fungsi & parameter bernama saat mengetik rumus "=...". */
export function getFormulaAutocomplete(
  input: string,
  namedParams: readonly string[] = [],
): { token: string; label: string; insert: string; kind: "fn" | "param" }[] {
  const trimmed = input.trim();
  if (!trimmed.startsWith("=")) return [];
  const m = /([A-Za-z_][A-Za-z0-9_]*)$/.exec(trimmed);
  if (!m) return [];
  const prefix = m[1].toUpperCase();
  const out: { token: string; label: string; insert: string; kind: "fn" | "param" }[] = [];
  for (const p of namedParams) {
    if (p.toUpperCase().startsWith(prefix)) {
      out.push({ token: m[1], label: `${p} (Parameter)`, insert: p, kind: "param" });
    }
  }
  for (const f of EXCEL_FUNCTIONS_CATALOG) {
    if (f.name.startsWith(prefix)) {
      out.push({ token: m[1], label: `${f.signature} — ${f.desc}`, insert: `${f.name}(`, kind: "fn" });
    }
  }
  return out.slice(0, 10);
}
