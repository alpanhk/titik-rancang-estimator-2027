// Parser rumus aritmetika yang aman — tokenizer + shunting-yard. Tidak ada eval / Function constructor.
// Mendukung: + − * / × : ( ), desimal koma (1.250,50) dan titik (1250.5), tanda negatif, persen (10% = 0,10),
// kurung tidak seimbang → error, pembagian dengan nol → error, formula kosong → error.

import { evaluateExcelFormula, type SpreadsheetEvalContext } from "./excelFormulaEngine";

export type FormulaError = "kosong" | "token" | "kurung" | "operator" | "nol" | "hasil";

export interface FormulaResult {
  ok: boolean;
  value: number | null;
  error?: FormulaError;
  message?: string;
}

/** Normalisasi token angka: mendukung format Indonesia ("1.250,50", "12,5") maupun Internasional ("1,250.50", "12.5"). */
export function normalizeNumberToken(tok: string): number | null {
  if (tok.includes(",") && tok.includes(".")) {
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(tok)) return Number(tok.replace(/\./g, "").replace(",", "."));
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(tok)) return Number(tok.replace(/,/g, ""));
    return null;
  }
  if (/^\d{1,3}(,\d{3}){2,}$/.test(tok)) return Number(tok.replace(/,/g, ""));
  if (tok.includes(",")) {
    const parts = tok.split(",");
    if (parts.length > 2) return null;
    const v = Number(parts.join("."));
    return isFinite(v) ? v : null;
  }
  if (/^\d{1,3}(\.\d{3})+$/.test(tok)) return Number(tok.replace(/\./g, "")); // 1.250 = 1250
  const v = Number(tok);
  return isFinite(v) ? v : null;
}

type Tok = { t: "num"; v: number } | { t: "op"; v: string } | { t: "lp" } | { t: "rp" };

export function tokenize(src: string): Tok[] | FormulaError {
  const s = src.trim();
  if (!s) return "kosong";
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.,]/.test(ch)) {
      let j = i;
      while (j < s.length && /[0-9.,]/.test(s[j])) j++;
      const v = normalizeNumberToken(s.slice(i, j));
      if (v === null) return "token";
      out.push({ t: "num", v });
      i = j;
      continue;
    }
    if (ch === "+" || ch === "-" || ch === "*" || ch === "/" || ch === "×" || ch === ":") {
      out.push({ t: "op", v: ch === "×" ? "*" : ch === ":" ? "/" : ch });
      i++;
      continue;
    }
    if (ch === "(" || ch === ")") {
      out.push(ch === "(" ? { t: "lp" } : { t: "rp" });
      i++;
      continue;
    }
    if (ch === "%") {
      out.push({ t: "op", v: "%" });
      i++;
      continue;
    }
    return "token";
  }
  return out;
}

const PRECEDENCE: Record<string, number> = { "+": 1, "-": 1, "*": 2, "/": 2, "%": 3 };

export function evalFormula(raw: string, ctx?: SpreadsheetEvalContext): FormulaResult {
  const src = raw.trim().replace(/^=/, "");
  if (!src.trim()) return { ok: false, value: null, error: "kosong", message: msg("kosong") };
  // Bila memuat fungsi Excel, parameter bernama, referensi sel, pemisah ';', kutip, atau perbandingan (< > = ^), evaluasi via mesin Excel aman:
  if (/[A-Za-z_$;'"<>^=]/.test(src)) {
    const out = evaluateExcelFormula(raw, ctx);
    if (out.ok && out.value !== null) return { ok: true, value: out.value };
    const mapped: FormulaError =
      out.errorCode === "#DIV/0!"
        ? "nol"
        : out.errorCode === "#EMPTY!"
          ? "kosong"
          : out.message?.includes("kurung")
            ? "kurung"
            : "token";
    return { ok: false, value: null, error: mapped, message: out.message ?? msg(mapped) };
  }
  const toks = tokenize(src);
  if (typeof toks === "string") return { ok: false, value: null, error: toks, message: msg(toks) };
  // ubah tanda minus di awal / setelah operator / setelah kurung buka menjadi negasi unary
  const normalized: Tok[] = [];
  let prev: Tok | null = null;
  for (const t of toks) {
    if (t.t === "op" && t.v === "-" && (!prev || (prev.t === "op" && prev.v !== "%") || prev.t === "lp")) {
      normalized.push({ t: "num", v: 0 });
    }
    normalized.push(t);
    prev = t;
  }
  // shunting-yard
  const out: Tok[] = [];
  const ops: string[] = [];
  const isRightAssoc = (o: string) => o === "%";
  for (const t of normalized) {
    if (t.t === "num") {
      out.push(t);
      continue;
    }
    if (t.t === "op") {
      while (ops.length) {
        const top = ops[ops.length - 1];
        const p1 = PRECEDENCE[t.v];
        const p2 = PRECEDENCE[top];
        if (!isRightAssoc(t.v) && p2 >= p1) out.push({ t: "op", v: ops.pop() as string });
        else break;
      }
      ops.push(t.v);
      continue;
    }
    if (t.t === "lp") {
      ops.push("(");
      continue;
    }
    if (t.t === "rp") {
      let found = false;
      while (ops.length) {
        const top = ops.pop() as string;
        if (top === "(") {
          found = true;
          break;
        }
        out.push({ t: "op", v: top });
      }
      if (!found) return { ok: false, value: null, error: "kurung", message: msg("kurung") };
    }
  }
  while (ops.length) {
    const top = ops.pop() as string;
    if (top === "(") return { ok: false, value: null, error: "kurung", message: msg("kurung") };
    out.push({ t: "op", v: top });
  }
  // evaluasi postfix
  const st: number[] = [];
  const bin = (a: number, b: number, o: string) => {
    if (o === "+") return a + b;
    if (o === "-") return a - b;
    if (o === "*") return a * b;
    if (o === "/") {
      if (b === 0) throw new Error("nol");
      return a / b;
    }
    return NaN;
  };
  try {
    for (const t of out) {
      if (t.t === "num") {
        st.push(t.v);
        continue;
      }
      if (t.t === "op" && t.v === "%") {
        const a = st.pop();
        if (a === undefined) return { ok: false, value: null, error: "operator", message: msg("operator") };
        st.push(a / 100);
        continue;
      }
      const b = st.pop();
      const a = st.pop();
      if (a === undefined || b === undefined) return { ok: false, value: null, error: "operator", message: msg("operator") };
      st.push(bin(a, b, t.t === "op" ? t.v : ""));
    }
  } catch {
    return { ok: false, value: null, error: "nol", message: msg("nol") };
  }
  if (st.length !== 1) return { ok: false, value: null, error: "operator", message: msg("operator") };
  const v = st[0];
  if (!isFinite(v)) return { ok: false, value: null, error: "hasil", message: msg("hasil") };
  return { ok: true, value: v };
}

const msg = (e: string) =>
  ({
    kosong: "Rumus kosong",
    token: "Ada karakter atau angka yang tidak dikenali",
    kurung: "Tanda kurung buka/tutup tidak seimbang",
    operator: "Penempatan operator atau jumlah operand tidak benar",
    nol: "Pembagian dengan nol",
    hasil: "Hasil di luar batas angka",
  }[e] ?? "Rumus tidak valid");

/** Angka atau rumus: "16,5", "-1.250,5", "=30*((0,6+0,5)/2)*1*1". Nilai kosong → null. */
export function parseNumeric(raw: string): FormulaResult {
  const s = raw.trim();
  if (!s) return { ok: true, value: 0 };
  if (s.startsWith("=")) return evalFormula(s);
  const v = normalizeNumberToken(s);
  return v === null ? { ok: false, value: null, error: "token", message: "Angka tidak dikenali — pakai format Indonesia, mis. 16,5 atau 1.250,50" } : { ok: true, value: v };
}
